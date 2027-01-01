'use strict';

/*
 * ioBroker adapter for Display-Augen devices (animated eyes on two round displays, ESP32).
 * Polls the device's status document (GET /etat) and sends commands over its local HTTP API.
 */

const utils = require('@iobroker/adapter-core');
const { CHANNELS, STATES, BY_ID } = require('./lib/definitions');
const notify = require('./lib/notify');

const HTTP_TIMEOUT_MS = 5000;
const MIN_INTERVAL_S = 5;
const MAX_INTERVAL_S = 3600;
const MAX_BACKOFF_S = 300;
const HOST_PATTERN = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;

class DisplayEyes extends utils.Adapter {
    /**
     * @param {Partial<utils.AdapterOptions>} [options] - Adapter options
     */
    constructor(options) {
        super({
            ...options,
            name: 'display-eyes',
        });
        this.devices = [];
        this.intervalS = 10;
        this.stopping = false;
        this.lang = 'en';
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    async onReady() {
        await this.setStateAsync('info.connection', false, true);

        const interval = Math.round(Number(this.config.interval));
        this.intervalS = Number.isFinite(interval) ? Math.min(MAX_INTERVAL_S, Math.max(MIN_INTERVAL_S, interval)) : 10;

        try {
            const sys = await this.getForeignObjectAsync('system.config');
            this.lang = (sys && sys.common && sys.common.language) || 'en';
        } catch {
            this.lang = 'en';
        }

        const seen = new Set();
        for (const row of Array.isArray(this.config.devices) ? this.config.devices : []) {
            const ip = String((row && row.ip) || '').trim();
            if (!ip) {
                continue;
            }
            if (!HOST_PATTERN.test(ip)) {
                this.log.warn(`Ignoring device "${row.name || ip}": "${ip}" is not a valid host name or IP address`);
                continue;
            }
            if (seen.has(ip.toLowerCase())) {
                this.log.warn(`Ignoring duplicate device address ${ip}`);
                continue;
            }
            seen.add(ip.toLowerCase());
            this.devices.push({
                name: String(row.name || '').trim() || ip,
                ip,
                id: null,
                online: false,
                failures: 0,
                created: new Set(),
                values: new Map(),
                title: '',
                timer: undefined,
                cfg: row,
                bat: null,
            });
            if (row.lowBat && !notify.selectedServices(row).length) {
                this.log.warn(`Low battery notification of "${row.name || ip}" is on, but no instance is selected`);
            }
        }

        await this.removeUnconfiguredDevices();

        if (!this.devices.length) {
            this.log.warn('No device configured. Add the address of each figure in the adapter settings.');
            return;
        }
        this.subscribeStates('*');
        this.log.info(`Polling ${this.devices.length} device(s) every ${this.intervalS} s`);
        for (const dev of this.devices) {
            void this.poll(dev);
        }
    }

    /**
     * Deletes device objects whose address is no longer configured and remembers the ids of the configured ones.
     */
    async removeUnconfiguredDevices() {
        const objs = await this.getAdapterObjectsAsync();
        for (const [fullId, obj] of Object.entries(objs)) {
            if (obj.type !== 'device') {
                continue;
            }
            const id = fullId.substring(this.namespace.length + 1);
            const ip = obj.native && obj.native.ip;
            const dev = this.devices.find(d => typeof ip === 'string' && d.ip.toLowerCase() === ip.toLowerCase());
            if (dev && !dev.id) {
                dev.id = id;
                continue;
            }
            this.log.info(`Removing objects of device ${id}, its address is no longer configured`);
            await this.delObjectAsync(id, { recursive: true });
        }
    }

    /**
     * Builds a clean object id from external data.
     *
     * @param {unknown} raw - id candidate
     * @returns {string} sanitized id (A-Za-z0-9_-)
     */
    cleanId(raw) {
        return String(raw || '')
            .replace(this.FORBIDDEN_CHARS, '_')
            .replace(/[^A-Za-z0-9_-]/g, '_')
            .toLowerCase();
    }

    /**
     * HTTP request to a device.
     *
     * @param {DisplayEyes["devices"][number]} dev - device
     * @param {string} path - URL path
     * @param {object} [body] - JSON body; with a body the request is a POST
     * @returns {Promise<Record<string, unknown> | null>} parsed JSON response or null for responses without JSON
     */
    async request(dev, path, body) {
        const post = body !== undefined;
        const res = await fetch(`http://${dev.ip}${path}`, {
            method: post ? 'POST' : 'GET',
            headers: post ? { 'Content-Type': 'application/json' } : undefined,
            body: post ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const type = res.headers.get('content-type') || '';
        return type.includes('application/json') ? res.json() : null;
    }

    /**
     * Polls one device and schedules the next poll.
     *
     * @param {DisplayEyes["devices"][number]} dev - device
     */
    async poll(dev) {
        dev.timer = undefined;
        try {
            const etat = await this.request(dev, '/etat');
            await this.applyEtat(dev, etat);
            await this.checkBattery(dev, etat);
            if (!dev.online) {
                this.log.info(`Connected to ${dev.name} (${dev.ip})`);
            }
            dev.online = true;
            dev.failures = 0;
        } catch (err) {
            if (this.stopping) {
                return;
            }
            if (dev.online || dev.failures === 0) {
                this.log.warn(`${dev.name} (${dev.ip}) is not reachable: ${err.message}. Retrying in the background.`);
            }
            dev.online = false;
            dev.failures++;
            if (dev.id) {
                await this.setStateChangedAsync(`${dev.id}.info.unreach`, true, true);
            }
        }
        await this.updateConnection();
        if (!this.stopping) {
            const delay = dev.failures
                ? Math.min(MAX_BACKOFF_S, this.intervalS * 2 ** Math.min(dev.failures - 1, 6))
                : this.intervalS;
            dev.timer = this.setTimeout(() => void this.poll(dev), delay * 1000);
        }
    }

    /**
     * Polls a device again soon (after a command), replacing the scheduled poll.
     *
     * @param {DisplayEyes["devices"][number]} dev - device
     * @param {number} ms - delay
     */
    pollSoon(dev, ms) {
        if (this.stopping || !dev.timer) {
            return;
        }
        this.clearTimeout(dev.timer);
        dev.timer = this.setTimeout(() => void this.poll(dev), ms);
    }

    /**
     * Sets info.connection: true while all configured devices are reachable.
     */
    async updateConnection() {
        if (this.stopping) {
            return;
        }
        await this.setStateChangedAsync(
            'info.connection',
            this.devices.length > 0 && this.devices.every(d => d.online),
            true,
        );
    }

    /**
     * Creates missing objects and writes all values of a status document.
     *
     * @param {DisplayEyes["devices"][number]} dev - device
     * @param {Record<string, unknown>} e - status document of the device (GET /etat)
     * @param {string} [force] - state id that is written even if unchanged (confirmation of a command)
     */
    async applyEtat(dev, e, force) {
        if (!e || typeof e !== 'object') {
            throw new Error('invalid status document');
        }
        if (!dev.id) {
            dev.id = this.cleanId(e.id || e.hote_local || dev.ip);
        }
        const title = String(e.nom || dev.name);
        if (!dev.created.size) {
            await this.extendObjectAsync(dev.id, { type: 'device', common: { name: title }, native: { ip: dev.ip } });
            dev.title = title;
            for (const [ch, name] of Object.entries(CHANNELS)) {
                await this.extendObjectAsync(`${dev.id}.${ch}`, { type: 'channel', common: { name }, native: {} });
            }
        } else if (title !== dev.title) {
            await this.extendObjectAsync(dev.id, { common: { name: title } });
            dev.title = title;
        }
        for (const def of STATES) {
            if (def.available && !def.available(e)) {
                continue;
            }
            const sid = `${dev.id}.${def.id}`;
            if (!dev.created.has(def.id)) {
                await this.setObjectNotExistsAsync(sid, {
                    type: 'state',
                    common: { name: def.name, ...def.common },
                    native: {},
                });
                dev.created.add(def.id);
            }
            if (def.id === 'info.unreach') {
                await this.setStateChangedAsync(sid, false, true);
                continue;
            }
            if (!def.get) {
                continue;
            }
            const val = def.get(e);
            if (val === undefined || val === null) {
                continue;
            }
            dev.values.set(def.id, val);
            if (force === def.id) {
                await this.setStateAsync(sid, val, true);
            } else {
                await this.setStateChangedAsync(sid, val, true);
            }
        }
    }

    /**
     * Low battery detection and notification, once per poll.
     *
     * @param {DisplayEyes["devices"][number]} dev - device
     * @param {Record<string, unknown>} e - status document of the device
     */
    async checkBattery(dev, e) {
        const def = BY_ID.get('sensors.battery_voltage');
        const voltage = def.available(e) ? def.get(e) : undefined;
        if (typeof voltage !== 'number') {
            return; // no battery measurement on this board or measurement switched off
        }
        const sid = `${dev.id}.sensors.battery_low`;
        if (!dev.bat) {
            // after a restart: a warning that was already sent is not sent again
            const st = await this.getStateAsync(sid);
            dev.bat = { low: !!(st && st.val), below: 0 };
        }
        const threshold = notify.lowVoltage(dev.cfg);
        const next = notify.nextBatteryState(dev.bat, voltage, threshold);
        dev.bat = { low: next.low, below: next.below };
        await this.setStateChangedAsync(sid, next.low, true);
        if (!next.changed) {
            return;
        }
        if (!next.low) {
            this.log.info(`${dev.name}: battery OK again (${voltage} V)`);
            return;
        }
        this.log.warn(`${dev.name}: battery low (${voltage} V, threshold ${threshold} V)`);
        if (!dev.cfg.lowBat) {
            return;
        }
        const msg = notify.buildMessage('low', this.lang, dev.title || dev.name, voltage, dev.cfg.lowBatText);
        const { sent } = await notify.notify(this, dev.cfg, msg);
        if (sent.length) {
            this.log.info(`${dev.name}: low battery reported over ${sent.join(', ')}`);
        }
    }

    /**
     * Messages from the admin UI: test of the low battery notification of one device row.
     *
     * @param {ioBroker.Message} obj - message
     */
    async onMessage(obj) {
        if (!obj || obj.command !== 'testNotify' || !obj.callback) {
            return;
        }
        const row = {};
        for (const [k, v] of Object.entries(obj.message && typeof obj.message === 'object' ? obj.message : {})) {
            // fields that are not set arrive from the admin pattern as "undefined"
            row[k] = typeof v === 'string' && v !== 'undefined' && v !== 'null' ? v : '';
        }
        let answer;
        if (!notify.selectedServices(row).length) {
            answer = { error: 'noService' };
        } else {
            const name = row.name || row.ip || 'Display-Augen';
            const { failed } = await notify.notify(this, row, notify.buildMessage('test', this.lang, name, undefined));
            answer = failed.length ? { error: `${failed.join(', ')}` } : { result: 'testSent' };
        }
        this.sendTo(obj.from, obj.command, answer, obj.callback);
    }

    /**
     * Is called if a subscribed state changes.
     *
     * @param {string} id - State ID
     * @param {ioBroker.State | null | undefined} state - State object
     */
    async onStateChange(id, state) {
        if (!state || state.ack || this.stopping) {
            return;
        }
        const parts = id.substring(this.namespace.length + 1).split('.');
        const dev = this.devices.find(d => d.id === parts[0]);
        const key = parts.slice(1).join('.');
        const def = BY_ID.get(key);
        if (!dev || !def || !def.cmd) {
            return;
        }
        const button = def.common.role === 'button';
        const cmd = def.cmd(state.val);
        if (!cmd) {
            this.log.warn(`Invalid value "${state.val}" for ${key} of ${dev.name}`);
            await this.confirm(dev, def.id, id);
            return;
        }
        try {
            this.log.debug(`${dev.name}: ${key} = ${state.val} -> POST ${cmd.path}`);
            const etat = await this.request(dev, cmd.path, cmd.body || {});
            if (button) {
                await this.setStateAsync(id, state.val, true);
            }
            if (etat && typeof etat === 'object') {
                await this.applyEtat(dev, etat, def.id);
            } else if (!button) {
                await this.confirm(dev, def.id, id);
            }
            // an update or a restart changes the status a little later
            this.pollSoon(dev, key === 'firmware.install' ? 20000 : 1500);
        } catch (err) {
            this.log.warn(`Command ${key} to ${dev.name} (${dev.ip}) failed: ${err.message}`);
            if (button) {
                await this.setStateAsync(id, state.val, true);
            } else {
                await this.confirm(dev, def.id, id);
            }
        }
    }

    /**
     * Confirms a command with the value the device really has (last known value).
     *
     * @param {DisplayEyes["devices"][number]} dev - device
     * @param {string} key - state id below the device
     * @param {string} id - full state id
     */
    async confirm(dev, key, id) {
        if (dev.values.has(key)) {
            await this.setStateAsync(id, dev.values.get(key), true);
        }
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param {() => void} callback - Callback function
     */
    onUnload(callback) {
        try {
            this.stopping = true;
            for (const dev of this.devices) {
                if (dev.timer) {
                    this.clearTimeout(dev.timer);
                    dev.timer = undefined;
                }
            }
            void this.setState('info.connection', false, true);
        } catch (error) {
            this.log.error(`Error during unloading: ${error.message}`);
        } finally {
            callback();
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    /**
     * @param {Partial<utils.AdapterOptions>} [options] - Adapter options
     */
    module.exports = options => new DisplayEyes(options);
} else {
    // otherwise start the instance directly
    new DisplayEyes();
}
