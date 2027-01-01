'use strict';

/* global describe, it */

const assert = require('node:assert/strict');
const n = require('./notify');

/**
 * Fake adapter: records sendTo calls and written foreign states
 *
 * @param {(inst: string) => object} [answer] - answer of sendTo per instance
 */
function fakeAdapter(answer) {
    const calls = [];
    return {
        calls,
        log: { warn: () => {} },
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: t => clearTimeout(t),
        sendTo: (inst, cmd, msg, cb) => {
            calls.push({ inst, cmd, msg });
            cb(answer ? answer(inst) : { result: 'ok' });
        },
        setForeignStateAsync: async (id, val, ack) => calls.push({ id, val, ack }),
    };
}

describe('low battery messages', () => {
    it('have all 11 languages without copies of the English text', () => {
        assert.deepEqual(Object.keys(n.MESSAGES).sort(), [...n.LANGUAGES].sort());
        for (const l of n.LANGUAGES.filter(x => x !== 'en')) {
            for (const k of Object.keys(n.MESSAGES.en)) {
                assert.ok(n.MESSAGES[l][k], `${l}.${k}`);
                assert.notEqual(n.MESSAGES[l][k], n.MESSAGES.en[k], `${l}.${k} is English`);
            }
        }
    });
    it('fill in name and voltage in the system language', () => {
        assert.equal(
            n.buildMessage('low', 'de', 'Rudolf', 3.4).text,
            'Rudolf: Der Akku ist fast leer (3,40 V). Bitte aufladen.',
        );
        assert.equal(
            n.buildMessage('low', 'xx', 'Rudolf', 3.4).text,
            'Rudolf: the battery is low (3.40 V). Please charge it.',
        );
        assert.equal(n.buildMessage('low', 'en', 'Olaf', 3.42, ' {name} at {voltage} V ').text, 'Olaf at 3.42 V');
        assert.equal(
            n.buildMessage('test', 'en', 'Olaf', undefined, 'ignored').text,
            n.MESSAGES.en.test.replace('{name}', 'Olaf'),
        );
    });
});

describe('low battery detection', () => {
    it('needs two low readings and clears only above threshold + hysteresis', () => {
        let s = { low: false, below: 0 };
        const step = v => (s = n.nextBatteryState(s, v, 3.5));
        assert.equal(step(3.4).low, false);
        assert.equal(step(3.6).below, 0);
        step(3.4);
        const r = step(3.45);
        assert.equal(r.low, true);
        assert.equal(r.changed, true);
        assert.equal(step(3.3).changed, false);
        assert.equal(step(3.6).low, true);
        const ok = step(3.65);
        assert.equal(ok.low, false);
        assert.equal(ok.changed, true);
    });
    it('uses the configured threshold or the default', () => {
        assert.equal(n.lowVoltage({ lowBatVoltage: 3.6 }), 3.6);
        assert.equal(n.lowVoltage({ lowBatVoltage: 'x' }), n.DEFAULT_LOW_VOLTAGE);
        assert.equal(n.lowVoltage({ lowBatVoltage: 12 }), n.DEFAULT_LOW_VOLTAGE);
        assert.equal(n.lowVoltage({}), n.DEFAULT_LOW_VOLTAGE);
    });
});

describe('notification services', () => {
    it('accept only instances of the matching adapter', () => {
        const row = {
            telegram: 'telegram.0',
            sayit: 'telegram.1',
            email: 'email.x',
            signal: 'signal-cmb.2',
            pushover: '',
        };
        assert.deepEqual(
            n.selectedServices(row).map(s => s.instance),
            ['telegram.0', 'signal-cmb.2'],
        );
    });
    it('send the message to every selected instance', async () => {
        const a = fakeAdapter();
        const row = {
            telegram: 'telegram.0',
            telegramUser: 'anna, ben',
            sayit: 'sayit.1',
            pushover: 'pushover.0',
            email: 'email.0',
            emailTo: 'a@example.com',
            whatsapp: 'whatsapp-cmb.0',
            signal: 'signal-cmb.0',
        };
        const msg = { text: 'T', title: 'H' };
        const res = await n.notify(a, row, msg);
        assert.equal(res.failed.length, 0);
        assert.deepEqual(a.calls, [
            { inst: 'telegram.0', cmd: 'send', msg: { text: 'T', user: 'anna, ben' } },
            { id: 'sayit.1.tts.text', val: 'T', ack: false },
            { inst: 'pushover.0', cmd: 'send', msg: { message: 'T', title: 'H' } },
            { inst: 'email.0', cmd: 'send', msg: { subject: 'H', text: 'T', to: 'a@example.com' } },
            { inst: 'whatsapp-cmb.0', cmd: 'send', msg: { text: 'T' } },
            { inst: 'signal-cmb.0', cmd: 'send', msg: { text: 'T' } },
        ]);
    });
    it('report instances that answer with an error', async () => {
        const a = fakeAdapter(inst => (inst === 'email.0' ? { error: 'no server' } : { result: 'ok' }));
        const res = await n.notify(a, { telegram: 'telegram.0', email: 'email.0' }, { text: 'T', title: 'H' });
        assert.deepEqual(res, { sent: ['telegram.0'], failed: ['email.0'] });
    });
});
