'use strict';

/* global describe, it */

const assert = require('node:assert/strict');
const { STATES, BY_ID, rgbToHex, hexToRgb, clamp } = require('./definitions');

const ETAT = {
    id: 'a1b2c3',
    nom: 'Rudolf',
    version: '1.9-da.12',
    carte: 'XIAO ESP32-S3',
    hote_local: 'rudolf',
    reseau: { ip: '192.168.1.57', mqtt: false },
    yeux: { state: 'ON', brightness: 200, color: { r: 120, g: 70, b: 30 }, effect: 'brun' },
    nez: { state: 'OFF', brightness: 80, color: { r: 255, g: 0, b: 0 }, effect: 'pulsation' },
    anim: { caractere: 1, style: 2 },
    prog: { actif: true },
    figure: { face: true, paup: '#cdb6a7', brauen: false },
    sensoren: { pir: true, akku: true, pir_pin: 8, akku_pin: 1 },
    batterie: 3925,
    ton: { an: true, modus: 0, titel: 1, vol: 20, pause: 30, anzahl: 3, geste: 4, pin: 44 },
    maj: { derniere: '1.9-da.13', dispo: true },
    ips: 31.4,
    memoire: 180000,
};

describe('colour conversion', () => {
    it('converts rgb to hex and back', () => {
        assert.equal(rgbToHex({ r: 120, g: 70, b: 30 }), '#78461e');
        assert.deepEqual(hexToRgb('#78461e'), { r: 120, g: 70, b: 30 });
        assert.deepEqual(hexToRgb('78461E'), { r: 120, g: 70, b: 30 });
    });
    it('rejects invalid colours', () => {
        assert.equal(hexToRgb('red'), null);
        assert.equal(hexToRgb('#12345'), null);
    });
    it('clamps numbers', () => {
        assert.equal(clamp(300, 8, 255), 255);
        assert.equal(clamp('abc', 1, 5), 1);
        assert.equal(clamp(3.6, 0, 10), 4);
    });
});

describe('state definitions', () => {
    it('have unique ids, English names and consistent roles', () => {
        assert.equal(BY_ID.size, STATES.length);
        for (const s of STATES) {
            assert.match(s.id, /^[a-z]+\.[a-z_]+$/, s.id);
            assert.match(s.name, /^[A-Za-z ,]+$/, s.id);
            const { role, read, write, type } = s.common;
            if (role === 'button') {
                assert.equal(read, false, s.id);
                assert.equal(write, true, s.id);
                assert.equal(type, 'boolean', s.id);
            }
            if (/^(value|indicator)/.test(role || '')) {
                assert.equal(write, false, s.id);
            }
            if (/^(switch|level)/.test(role || '')) {
                assert.equal(write, true, s.id);
            }
            if (write) {
                assert.equal(typeof s.cmd, 'function', `${s.id} is writable but has no command`);
            } else {
                assert.equal(s.cmd, undefined, `${s.id} is read-only but has a command`);
            }
            if (s.common.states) {
                for (const label of Object.values(s.common.states)) {
                    assert.match(label, /^[A-Za-z ]+$/, `${s.id}: label "${label}" must be English`);
                }
            }
        }
    });

    it('read all values from a status document', () => {
        const get = id => BY_ID.get(id).get(ETAT);
        assert.equal(get('eyes.on'), true);
        assert.equal(get('eyes.color'), '#78461e');
        assert.equal(get('eyes.effect'), 'brun');
        assert.equal(get('nose.on'), false);
        assert.equal(get('figure.eye_position'), 1);
        assert.equal(get('sensors.battery_voltage'), 3.93);
        assert.equal(get('sound.gesture'), 4);
        assert.equal(get('firmware.update_available'), true);
        assert.equal(get('info.ip'), '192.168.1.57');
    });

    it('hide states the board does not offer', () => {
        const without = { ...ETAT, ton: { pin: -1 }, sensoren: { pir_pin: -1, akku_pin: -1 } };
        for (const id of ['sound.enabled', 'sound.play', 'sensors.motion_sensor_enabled', 'sensors.battery_voltage']) {
            assert.equal(BY_ID.get(id).available(without), false, id);
            assert.equal(BY_ID.get(id).available(ETAT), true, id);
        }
    });

    it('build the HTTP commands of the firmware', () => {
        const cmd = (id, v) => BY_ID.get(id).cmd(v);
        assert.deepEqual(cmd('eyes.on', false), { path: '/yeux', body: { state: 'OFF' } });
        assert.deepEqual(cmd('eyes.brightness', 999), { path: '/yeux', body: { brightness: 255 } });
        assert.deepEqual(cmd('eyes.color', '#ff8000'), { path: '/yeux', body: { color: { r: 255, g: 128, b: 0 } } });
        assert.equal(cmd('eyes.color', 'nope'), null);
        assert.deepEqual(cmd('eyes.effect', 'arc-en-ciel'), { path: '/yeux', body: { effect: 'arc-en-ciel' } });
        assert.equal(cmd('eyes.effect', 'personnalisée'), null);
        assert.deepEqual(cmd('animation.style', 1), { path: '/anim', body: { style: 1 } });
        assert.deepEqual(cmd('figure.eye_position', 0), { path: '/figure', body: { face: false } });
        assert.deepEqual(cmd('schedule.enabled', true), { path: '/prog', body: { actif: true } });
        assert.deepEqual(cmd('sound.gesture', 4), { path: '/ton', body: { geste: 4 } });
        assert.deepEqual(cmd('sound.play', true), { path: '/ton', body: { test: true } });
        assert.deepEqual(cmd('actions.nod', true), { path: '/nicken' });
        assert.deepEqual(cmd('firmware.install', true), { path: '/maj/installer' });
    });
});
