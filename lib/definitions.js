'use strict';

/**
 * Object and state definitions for one Display-Augen device.
 *
 * Every state maps a value of the device's status document (GET /etat) to an ioBroker state and,
 * if writable, a state value back to an HTTP command (POST <path> with a JSON body).
 * The device-side names (French/German, from the firmware) appear only as keys of common.states
 * and inside the HTTP payloads; everything shown to the user is English.
 */

/** Eye tints of the firmware (TEINTE_NOM) plus rainbow and custom colour */
const EYE_EFFECTS = {
    brun: 'Brown',
    noisette: 'Hazel',
    vert: 'Green',
    bleu: 'Blue',
    gris: 'Grey',
    violet: 'Violet',
    rose: 'Pink',
    or: 'Gold',
    noir: 'Black',
    'arc-en-ciel': 'Rainbow',
    personnalisée: 'Custom colour',
};

/** Nose LED effects of the firmware (NEZ_EFFETS) */
const NOSE_EFFECTS = {
    fixe: 'Steady',
    pulsation: 'Pulse',
    clignote: 'Blink',
    scintille: 'Twinkle',
    'arc-en-ciel': 'Rainbow',
};

/** Channels below the device object */
const CHANNELS = {
    info: 'Information',
    eyes: 'Eyes',
    nose: 'Nose',
    animation: 'Animation',
    figure: 'Figure profile',
    actions: 'Actions',
    schedule: 'Schedule',
    sensors: 'Sensors',
    sound: 'Sound on motion',
    firmware: 'Firmware',
};

/**
 * Converts {r, g, b} to "#rrggbb".
 *
 * @param {{r?: number, g?: number, b?: number} | undefined} c - colour object of the device
 * @returns {string | undefined} hex colour
 */
function rgbToHex(c) {
    if (!c || typeof c !== 'object') {
        return undefined;
    }
    const h = v =>
        Math.max(0, Math.min(255, Number(v) || 0))
            .toString(16)
            .padStart(2, '0');
    return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/**
 * Converts "#rrggbb" (or "rrggbb") to {r, g, b}.
 *
 * @param {unknown} hex - colour string
 * @returns {{r: number, g: number, b: number} | null} colour object or null if invalid
 */
function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) {
        return null;
    }
    const v = parseInt(m[1], 16);
    return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}

/**
 * Clamps a number to a range.
 *
 * @param {unknown} v - value
 * @param {number} min - minimum
 * @param {number} max - maximum
 * @returns {number} clamped integer
 */
function clamp(v, min, max) {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}

const hasTon = e => !!e.ton && e.ton.pin >= 0;
const hasPir = e => !!e.sensoren && e.sensoren.pir_pin >= 0;
const hasAkku = e => !!e.sensoren && e.sensoren.akku_pin >= 0;

/**
 * State definitions.
 * id:        state id below the device (channel.state)
 * common:    ioBroker common part (without name, which is `name`)
 * available: (etat) => whether the device offers this state (default: always)
 * get:       (etat) => value for the state (undefined = do not update)
 * cmd:       (val) => {path, body} HTTP command for a write (writable states only)
 *
 */
const STATES = [
    // info
    {
        id: 'info.unreach',
        name: 'Device not reachable',
        common: { type: 'boolean', role: 'indicator.maintenance.unreach', read: true, write: false },
    },
    {
        id: 'info.name',
        name: 'Device name',
        common: { type: 'string', role: 'info.name', read: true, write: false },
        get: e => e.nom,
    },
    {
        id: 'info.hostname',
        name: 'Host name',
        common: { type: 'string', role: 'info.address', read: true, write: false },
        get: e => e.hote_local,
    },
    {
        id: 'info.ip',
        name: 'IP address',
        common: { type: 'string', role: 'info.ip', read: true, write: false },
        get: e => e.reseau && e.reseau.ip,
    },
    {
        id: 'info.firmware',
        name: 'Firmware version',
        common: { type: 'string', role: 'info.firmware', read: true, write: false },
        get: e => e.version,
    },
    {
        id: 'info.board',
        name: 'Board',
        common: { type: 'string', role: 'info.hardware', read: true, write: false },
        get: e => e.carte,
    },
    {
        id: 'info.fps',
        name: 'Frames per second',
        common: { type: 'number', role: 'value', unit: 'fps', read: true, write: false },
        get: e => e.ips,
    },
    {
        id: 'info.free_memory',
        name: 'Free memory',
        common: { type: 'number', role: 'value', unit: 'B', read: true, write: false },
        get: e => e.memoire,
    },
    {
        id: 'info.mqtt_connected',
        name: 'Device connected to MQTT broker',
        common: { type: 'boolean', role: 'indicator', read: true, write: false },
        get: e => e.reseau && !!e.reseau.mqtt,
    },

    // eyes
    {
        id: 'eyes.on',
        name: 'Eyes on',
        common: { type: 'boolean', role: 'switch.light', read: true, write: true },
        get: e => e.yeux && e.yeux.state === 'ON',
        cmd: v => ({ path: '/yeux', body: { state: v ? 'ON' : 'OFF' } }),
    },
    {
        id: 'eyes.brightness',
        name: 'Eye brightness',
        common: { type: 'number', role: 'level.brightness', min: 8, max: 255, read: true, write: true },
        get: e => e.yeux && e.yeux.brightness,
        cmd: v => ({ path: '/yeux', body: { brightness: clamp(v, 8, 255) } }),
    },
    {
        id: 'eyes.color',
        name: 'Eye colour',
        common: { type: 'string', role: 'level.color.rgb', read: true, write: true },
        get: e => e.yeux && rgbToHex(e.yeux.color),
        cmd: v => {
            const c = hexToRgb(v);
            return c ? { path: '/yeux', body: { color: c } } : null;
        },
    },
    {
        id: 'eyes.effect',
        name: 'Eye tint',
        common: { type: 'string', role: 'text', states: EYE_EFFECTS, read: true, write: true },
        get: e => e.yeux && e.yeux.effect,
        cmd: v => (v in EYE_EFFECTS && v !== 'personnalisée' ? { path: '/yeux', body: { effect: v } } : null),
    },

    // nose
    {
        id: 'nose.on',
        name: 'Nose light on',
        common: { type: 'boolean', role: 'switch.light', read: true, write: true },
        get: e => e.nez && e.nez.state === 'ON',
        cmd: v => ({ path: '/nez', body: { state: v ? 'ON' : 'OFF' } }),
    },
    {
        id: 'nose.brightness',
        name: 'Nose brightness',
        common: { type: 'number', role: 'level.brightness', min: 1, max: 255, read: true, write: true },
        get: e => e.nez && e.nez.brightness,
        cmd: v => ({ path: '/nez', body: { brightness: clamp(v, 1, 255) } }),
    },
    {
        id: 'nose.color',
        name: 'Nose colour',
        common: { type: 'string', role: 'level.color.rgb', read: true, write: true },
        get: e => e.nez && rgbToHex(e.nez.color),
        cmd: v => {
            const c = hexToRgb(v);
            return c ? { path: '/nez', body: { color: c } } : null;
        },
    },
    {
        id: 'nose.effect',
        name: 'Nose effect',
        common: { type: 'string', role: 'text', states: NOSE_EFFECTS, read: true, write: true },
        get: e => e.nez && e.nez.effect,
        cmd: v => (v in NOSE_EFFECTS ? { path: '/nez', body: { effect: v } } : null),
    },

    // animation
    {
        id: 'animation.character',
        name: 'Gaze character',
        common: {
            type: 'number',
            role: 'level',
            min: 0,
            max: 2,
            states: { 0: 'Calm', 1: 'Normal', 2: 'Lively' },
            read: true,
            write: true,
        },
        get: e => e.anim && e.anim.caractere,
        cmd: v => ({ path: '/anim', body: { caractere: clamp(v, 0, 2) } }),
    },
    {
        id: 'animation.style',
        name: 'Eye style',
        common: {
            type: 'number',
            role: 'level',
            min: 0,
            max: 2,
            states: { 0: 'Realistic', 1: 'Manga', 2: 'Chibi' },
            read: true,
            write: true,
        },
        get: e => e.anim && e.anim.style,
        cmd: v => ({ path: '/anim', body: { style: clamp(v, 0, 2) } }),
    },

    // figure profile
    {
        id: 'figure.eye_position',
        name: 'Eye position',
        common: {
            type: 'number',
            role: 'level',
            min: 0,
            max: 1,
            states: { 0: 'Side', 1: 'Front' },
            read: true,
            write: true,
        },
        get: e => e.figure && (e.figure.face ? 1 : 0),
        cmd: v => ({ path: '/figure', body: { face: Number(v) === 1 } }),
    },
    {
        id: 'figure.lid_color',
        name: 'Eyelid colour',
        common: { type: 'string', role: 'level.color.rgb', read: true, write: true },
        get: e => e.figure && e.figure.paup,
        cmd: v => {
            const c = hexToRgb(v);
            return c ? { path: '/figure', body: { paup: c } } : null;
        },
    },
    {
        id: 'figure.eyebrows',
        name: 'Eyebrows and facial expressions',
        common: { type: 'boolean', role: 'switch.enable', read: true, write: true },
        get: e => e.figure && !!e.figure.brauen,
        cmd: v => ({ path: '/figure', body: { brauen: !!v } }),
    },

    // actions
    {
        id: 'actions.blink',
        name: 'Blink',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        cmd: () => ({ path: '/cligner' }),
    },
    {
        id: 'actions.wink',
        name: 'Wink',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        cmd: () => ({ path: '/clin' }),
    },
    {
        id: 'actions.roll',
        name: 'Roll eyes',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        cmd: () => ({ path: '/rollen' }),
    },
    {
        id: 'actions.nod',
        name: 'Nod',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        cmd: () => ({ path: '/nicken' }),
    },

    // schedule
    {
        id: 'schedule.enabled',
        name: 'Schedule enabled',
        common: { type: 'boolean', role: 'switch.enable', read: true, write: true },
        get: e => e.prog && !!e.prog.actif,
        cmd: v => ({ path: '/prog', body: { actif: !!v } }),
    },

    // sensors
    {
        id: 'sensors.motion_sensor_enabled',
        name: 'Motion sensor enabled',
        common: { type: 'boolean', role: 'switch.enable', read: true, write: true },
        available: hasPir,
        get: e => !!e.sensoren.pir,
        cmd: v => ({ path: '/sensoren', body: { pir: !!v } }),
    },
    {
        id: 'sensors.battery_measurement_enabled',
        name: 'Battery measurement enabled',
        common: { type: 'boolean', role: 'switch.enable', read: true, write: true },
        available: hasAkku,
        get: e => !!e.sensoren.akku,
        cmd: v => ({ path: '/sensoren', body: { akku: !!v } }),
    },
    {
        id: 'sensors.battery_voltage',
        name: 'Battery voltage',
        common: { type: 'number', role: 'value.voltage', unit: 'V', read: true, write: false },
        available: hasAkku,
        get: e => (typeof e.batterie === 'number' && e.batterie > 0 ? Math.round(e.batterie / 10) / 100 : undefined),
    },
    {
        // set by the adapter (threshold in the instance settings), not by the device
        id: 'sensors.battery_low',
        name: 'Battery low',
        common: { type: 'boolean', role: 'indicator.maintenance.lowbat', read: true, write: false },
        available: hasAkku,
    },

    // sound on motion (boards with DFPlayer Mini)
    {
        id: 'sound.enabled',
        name: 'Sound on motion enabled',
        common: { type: 'boolean', role: 'switch.enable', read: true, write: true },
        available: hasTon,
        get: e => !!e.ton.an,
        cmd: v => ({ path: '/ton', body: { an: !!v } }),
    },
    {
        id: 'sound.gesture',
        name: 'Gesture with sound',
        common: {
            type: 'number',
            role: 'level',
            min: 0,
            max: 4,
            states: { 0: 'None', 1: 'Wink', 2: 'Roll eyes', 3: 'Random', 4: 'Nod' },
            read: true,
            write: true,
        },
        available: hasTon,
        get: e => e.ton.geste,
        cmd: v => ({ path: '/ton', body: { geste: clamp(v, 0, 4) } }),
    },
    {
        id: 'sound.mode',
        name: 'Track selection',
        common: {
            type: 'number',
            role: 'level',
            min: 0,
            max: 2,
            states: { 0: 'Random', 1: 'Next', 2: 'Fixed' },
            read: true,
            write: true,
        },
        available: hasTon,
        get: e => e.ton.modus,
        cmd: v => ({ path: '/ton', body: { modus: clamp(v, 0, 2) } }),
    },
    {
        id: 'sound.volume',
        name: 'Volume',
        common: { type: 'number', role: 'level.volume', min: 0, max: 30, read: true, write: true },
        available: hasTon,
        get: e => e.ton.vol,
        cmd: v => ({ path: '/ton', body: { vol: clamp(v, 0, 30) } }),
    },
    {
        id: 'sound.pause',
        name: 'Pause between sounds',
        common: { type: 'number', role: 'level.timer', unit: 's', min: 0, max: 600, read: true, write: true },
        available: hasTon,
        get: e => e.ton.pause,
        cmd: v => ({ path: '/ton', body: { pause: clamp(v, 0, 600) } }),
    },
    {
        id: 'sound.track',
        name: 'Fixed track',
        common: { type: 'number', role: 'level', min: 1, max: 255, read: true, write: true },
        available: hasTon,
        get: e => e.ton.titel,
        cmd: v => ({ path: '/ton', body: { titel: clamp(v, 1, 255) } }),
    },
    {
        id: 'sound.tracks',
        name: 'Number of tracks on the SD card',
        common: { type: 'number', role: 'level', min: 1, max: 255, read: true, write: true },
        available: hasTon,
        get: e => e.ton.anzahl,
        cmd: v => ({ path: '/ton', body: { anzahl: clamp(v, 1, 255) } }),
    },
    {
        id: 'sound.play',
        name: 'Play sound',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        available: hasTon,
        cmd: () => ({ path: '/ton', body: { test: true } }),
    },

    // firmware
    {
        id: 'firmware.latest_version',
        name: 'Latest firmware version',
        common: { type: 'string', role: 'text', read: true, write: false },
        get: e => (e.maj && e.maj.derniere) || '',
    },
    {
        id: 'firmware.update_available',
        name: 'Firmware update available',
        common: { type: 'boolean', role: 'indicator', read: true, write: false },
        get: e => !!(e.maj && e.maj.dispo),
    },
    {
        id: 'firmware.check',
        name: 'Check for firmware update',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        cmd: () => ({ path: '/maj/verifier' }),
    },
    {
        id: 'firmware.install',
        name: 'Install firmware update',
        common: { type: 'boolean', role: 'button', read: false, write: true },
        cmd: () => ({ path: '/maj/installer' }),
    },
];

const BY_ID = new Map(STATES.map(s => [s.id, s]));

module.exports = { CHANNELS, STATES, BY_ID, EYE_EFFECTS, NOSE_EFFECTS, rgbToHex, hexToRgb, clamp };
