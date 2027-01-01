'use strict';

/*
 * Low battery notification over adapters that are already installed (telegram, sayit, pushover, email,
 * whatsapp-cmb, signal-cmb). Every configured device has its own selection of instances.
 */

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];

/** Default texts, {name} = name of the figure, {voltage} = battery voltage */
const MESSAGES = {
    en: {
        low: '{name}: the battery is low ({voltage} V). Please charge it.',
        title: '{name}: battery low',
        test: '{name}: test message from the display-eyes adapter.',
    },
    de: {
        low: '{name}: Der Akku ist fast leer ({voltage} V). Bitte aufladen.',
        title: '{name}: Akku fast leer',
        test: '{name}: Testnachricht vom Adapter display-eyes.',
    },
    ru: {
        low: '{name}: аккумулятор почти разряжен ({voltage} В). Пожалуйста, зарядите его.',
        title: '{name}: аккумулятор разряжен',
        test: '{name}: тестовое сообщение от адаптера display-eyes.',
    },
    pt: {
        low: '{name}: a bateria está fraca ({voltage} V). Por favor, carregue-a.',
        title: '{name}: bateria fraca',
        test: '{name}: mensagem de teste do adaptador display-eyes.',
    },
    nl: {
        low: '{name}: de accu is bijna leeg ({voltage} V). Laad hem alstublieft op.',
        title: '{name}: accu bijna leeg',
        test: '{name}: testbericht van de adapter display-eyes.',
    },
    fr: {
        low: '{name} : la batterie est faible ({voltage} V). Veuillez la recharger.',
        title: '{name} : batterie faible',
        test: '{name} : message de test de l’adaptateur display-eyes.',
    },
    it: {
        low: '{name}: la batteria è quasi scarica ({voltage} V). Ricaricala, per favore.',
        title: '{name}: batteria scarica',
        test: '{name}: messaggio di prova dall’adattatore display-eyes.',
    },
    es: {
        low: '{name}: la batería está baja ({voltage} V). Por favor, cárgala.',
        title: '{name}: batería baja',
        test: '{name}: mensaje de prueba del adaptador display-eyes.',
    },
    pl: {
        low: '{name}: akumulator jest prawie rozładowany ({voltage} V). Proszę go naładować.',
        title: '{name}: niski poziom akumulatora',
        test: '{name}: wiadomość testowa z adaptera display-eyes.',
    },
    uk: {
        low: '{name}: акумулятор майже розряджений ({voltage} В). Будь ласка, зарядіть його.',
        title: '{name}: акумулятор розряджений',
        test: '{name}: тестове повідомлення від адаптера display-eyes.',
    },
    'zh-cn': {
        low: '{name}：电池电量低（{voltage} V），请充电。',
        title: '{name}：电池电量低',
        test: '{name}：来自 display-eyes 适配器的测试消息。',
    },
};

/** Battery voltage in V that counts as low when nothing valid is configured (1S LiPo) */
const DEFAULT_LOW_VOLTAGE = 3.5;
/** The warning is cleared again only this much above the threshold (no repeated messages from noise) */
const HYSTERESIS_V = 0.15;
/** Readings below the threshold in a row before the battery counts as low */
const LOW_READINGS = 2;

/**
 * Notification services. attr = attribute of the device row with the instance (e.g. "telegram.0"),
 * adapter = adapter name the instance must belong to.
 */
const SERVICES = [
    {
        attr: 'telegram',
        adapter: 'telegram',
        send: (a, inst, m, row) =>
            sendTo(a, inst, { text: m.text, ...(clean(row.telegramUser) ? { user: clean(row.telegramUser) } : {}) }),
    },
    {
        attr: 'sayit',
        adapter: 'sayit',
        send: (a, inst, m) => a.setForeignStateAsync(`${inst}.tts.text`, m.text, false),
    },
    {
        attr: 'pushover',
        adapter: 'pushover',
        send: (a, inst, m) => sendTo(a, inst, { message: m.text, title: m.title }),
    },
    {
        attr: 'email',
        adapter: 'email',
        send: (a, inst, m, row) =>
            sendTo(a, inst, {
                subject: m.title,
                text: m.text,
                ...(clean(row.emailTo) ? { to: clean(row.emailTo) } : {}),
            }),
    },
    {
        attr: 'whatsapp',
        adapter: 'whatsapp-cmb',
        send: (a, inst, m, row) =>
            sendTo(a, inst, { text: m.text, ...(clean(row.whatsappPhone) ? { phone: clean(row.whatsappPhone) } : {}) }),
    },
    {
        attr: 'signal',
        adapter: 'signal-cmb',
        send: (a, inst, m) => sendTo(a, inst, { text: m.text }),
    },
];

const SEND_TIMEOUT_MS = 10000;

/**
 * @param {unknown} v - config value
 * @returns {string} trimmed string
 */
function clean(v) {
    return typeof v === 'string' ? v.trim() : '';
}

/**
 * sendTo with a time limit; an adapter that does not answer counts as sent.
 *
 * @param {import('@iobroker/adapter-core').AdapterInstance} a - this adapter
 * @param {string} inst - target instance, e.g. telegram.0
 * @param {object} msg - message object
 * @returns {Promise<void>}
 */
function sendTo(a, inst, msg) {
    return new Promise((resolve, reject) => {
        let done = false;
        const timer = a.setTimeout(() => {
            done = true;
            resolve();
        }, SEND_TIMEOUT_MS);
        a.sendTo(inst, 'send', msg, res => {
            if (done) {
                return;
            }
            done = true;
            a.clearTimeout(timer);
            const err = res && typeof res === 'object' && res.error;
            err ? reject(new Error(typeof err === 'string' ? err : JSON.stringify(err))) : resolve();
        });
    });
}

/**
 * Instances selected in a device row, only valid ones ("adapter.N" of the right adapter).
 *
 * @param {Record<string, unknown>} row - device row of the configuration
 * @returns {{ service: typeof SERVICES[number], instance: string }[]} selected instances
 */
function selectedServices(row) {
    const out = [];
    for (const service of SERVICES) {
        const inst = clean(row && row[service.attr]);
        if (
            inst &&
            inst.startsWith(`${service.adapter}.`) &&
            /^\d+$/.test(inst.substring(service.adapter.length + 1))
        ) {
            out.push({ service, instance: inst });
        }
    }
    return out;
}

/**
 * Threshold of a device row.
 *
 * @param {Record<string, unknown>} row - device row
 * @returns {number} voltage in V
 */
function lowVoltage(row) {
    const v = Number(row && row.lowBatVoltage);
    return Number.isFinite(v) && v >= 2.5 && v <= 5 ? v : DEFAULT_LOW_VOLTAGE;
}

/**
 * Next state of the low battery detection.
 *
 * @param {{ low: boolean, below: number }} s - current state (low flag, readings below the threshold in a row)
 * @param {number} voltage - new reading in V
 * @param {number} threshold - threshold in V
 * @returns {{ low: boolean, below: number, changed: boolean }} new state; changed = low flag changed
 */
function nextBatteryState(s, voltage, threshold) {
    if (!s.low) {
        const below = voltage < threshold ? s.below + 1 : 0;
        const low = below >= LOW_READINGS;
        return { low, below, changed: low };
    }
    if (voltage >= threshold + HYSTERESIS_V) {
        return { low: false, below: 0, changed: true };
    }
    return { low: true, below: s.below, changed: false };
}

/**
 * Text of a message.
 *
 * @param {'low' | 'test'} kind - message kind
 * @param {string} lang - system language
 * @param {string} name - name of the figure
 * @param {number | undefined} voltage - battery voltage in V
 * @param {string} [custom] - text from the configuration, replaces the default text of a low battery message
 * @returns {{ text: string, title: string }} message
 */
function buildMessage(kind, lang, name, voltage, custom) {
    const l = LANGUAGES.includes(lang) ? lang : 'en';
    const t = MESSAGES[l];
    const v =
        typeof voltage === 'number'
            ? voltage.toLocaleString(l === 'zh-cn' ? 'zh-CN' : l, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
              })
            : '?';
    const fill = s => s.replace(/\{name\}/g, name).replace(/\{voltage\}/g, v);
    const text = kind === 'low' && clean(custom) ? clean(custom) : t[kind];
    return { text: fill(text), title: fill(t.title) };
}

/**
 * Sends a message over all instances selected in a device row.
 *
 * @param {import('@iobroker/adapter-core').AdapterInstance} a - this adapter
 * @param {Record<string, unknown>} row - device row with the selected instances
 * @param {{ text: string, title: string }} msg - message
 * @returns {Promise<{ sent: string[], failed: string[] }>} instances that got the message or failed
 */
async function notify(a, row, msg) {
    const sent = [];
    const failed = [];
    for (const { service, instance } of selectedServices(row)) {
        try {
            await service.send(a, instance, msg, row);
            sent.push(instance);
        } catch (err) {
            failed.push(instance);
            a.log.warn(`Notification over ${instance} failed: ${err.message}`);
        }
    }
    return { sent, failed };
}

module.exports = {
    LANGUAGES,
    MESSAGES,
    SERVICES,
    DEFAULT_LOW_VOLTAGE,
    HYSTERESIS_V,
    LOW_READINGS,
    selectedServices,
    lowVoltage,
    nextBatteryState,
    buildMessage,
    notify,
};
