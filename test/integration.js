const path = require('path');
const http = require('http');
const assert = require('node:assert/strict');
const { tests } = require('@iobroker/testing');

/** Simulated Display-Augen device: answers GET /etat and the POST commands like the firmware */
function createDevice() {
    const etat = {
        id: 'a1b2c3',
        nom: 'Rudolf',
        version: '1.9-da.12',
        carte: 'XIAO ESP32-S3',
        hote_local: 'rudolf',
        reseau: { ip: '127.0.0.1', mqtt: false },
        yeux: { state: 'ON', brightness: 200, color: { r: 120, g: 70, b: 30 }, effect: 'brun' },
        nez: { state: 'OFF', brightness: 80, color: { r: 255, g: 0, b: 0 }, effect: 'fixe' },
        anim: { caractere: 1, style: 0 },
        prog: { actif: false },
        figure: { face: false, paup: '#cdb6a7', brauen: false },
        sensoren: { pir: false, akku: false, pir_pin: 8, akku_pin: 1 },
        ton: { an: false, modus: 0, titel: 1, vol: 20, pause: 30, anzahl: 1, geste: 1, pin: 44 },
        maj: { derniere: '', dispo: false },
        ips: 30,
        memoire: 180000,
    };
    const posts = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', c => (body += c));
        req.on('end', () => {
            if (req.method === 'GET' && req.url === '/etat') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(etat));
            }
            if (req.method !== 'POST') {
                res.writeHead(404);
                return res.end();
            }
            const d = body ? JSON.parse(body) : {};
            posts.push({ path: req.url, body: d });
            if (req.url === '/yeux') {
                if (d.state) etat.yeux.state = d.state;
                if (typeof d.brightness === 'number') etat.yeux.brightness = Math.min(255, Math.max(8, d.brightness));
                if (d.color) etat.yeux.color = d.color;
            } else if (req.url === '/ton') {
                if (typeof d.vol === 'number') etat.ton.vol = d.vol;
            } else {
                res.writeHead(204);
                return res.end();
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(etat));
        });
    });
    return { etat, posts, server };
}

const wait = ms => new Promise(r => setTimeout(r, ms));

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('with a simulated device', getHarness => {
            let harness;
            const dev = createDevice();
            let port;
            before(async () => {
                harness = getHarness();
                await new Promise(r => dev.server.listen(0, '127.0.0.1', r));
                port = dev.server.address().port;
            });
            after(() => dev.server.close());

            it('creates the objects, reads the status and sends commands', async function () {
                this.timeout(60000);
                await harness.changeAdapterConfig('display-eyes', {
                    native: {
                        devices: [
                            {
                                name: 'Test',
                                ip: `127.0.0.1:${port}`,
                                lowBat: true,
                                lowBatVoltage: 3.5,
                                sayit: 'sayit.0',
                            },
                        ],
                        interval: 5,
                    },
                });
                await harness.startAdapterAndWait();
                await wait(3000);
                const get = async id => (await harness.states.getStateAsync(`display-eyes.0.a1b2c3.${id}`)) || {};

                const dobj = await harness.objects.getObjectAsync('display-eyes.0.a1b2c3');
                assert.equal(dobj && dobj.type, 'device');
                assert.equal(dobj.common.name, 'Rudolf');
                assert.equal((await get('eyes.brightness')).val, 200);
                assert.equal((await get('eyes.color')).val, '#78461e');
                assert.equal((await get('info.unreach')).val, false);
                assert.equal((await get('sound.volume')).val, 20);
                const conn = await harness.states.getStateAsync('display-eyes.0.info.connection');
                assert.equal(conn && conn.val, true);

                await harness.states.setStateAsync('display-eyes.0.a1b2c3.eyes.brightness', { val: 999, ack: false });
                await harness.states.setStateAsync('display-eyes.0.a1b2c3.actions.nod', { val: true, ack: false });
                await wait(2000);
                assert.deepEqual(
                    dev.posts.find(p => p.path === '/yeux'),
                    { path: '/yeux', body: { brightness: 255 } },
                );
                assert.ok(
                    dev.posts.some(p => p.path === '/nicken'),
                    'nod command sent',
                );
                const b = await get('eyes.brightness');
                assert.equal(b.val, 255);
                assert.equal(b.ack, true);
                assert.equal((await get('actions.nod')).ack, true);
            });

            it('reports a low battery over the selected instance', async function () {
                this.timeout(60000);
                // stands in for an installed sayit adapter: only its state tts.text is needed
                await harness.objects.setObjectAsync('sayit.0.tts.text', {
                    type: 'state',
                    common: { name: 'text', type: 'string', role: 'text', read: true, write: true },
                    native: {},
                });
                dev.etat.sensoren.akku = true;
                dev.etat.batterie = 3300;
                await wait(16000); // two polls below the threshold
                const low = await harness.states.getStateAsync('display-eyes.0.a1b2c3.sensors.battery_low');
                assert.equal(low && low.val, true);
                assert.equal(low.ack, true);
                const said = await harness.states.getStateAsync('sayit.0.tts.text');
                assert.ok(said && /battery is low \(3\.30 V\)/.test(String(said.val)), `spoken: ${said && said.val}`);
                assert.equal(said.ack, false);
                const obj = await harness.objects.getObjectAsync('display-eyes.0.a1b2c3.sensors.battery_low');
                assert.equal(obj.common.role, 'indicator.maintenance.lowbat');
            });

            it('answers the test button of the settings', async function () {
                this.timeout(30000);
                await harness.enableSendTo();
                const ask = message =>
                    new Promise(resolve => harness.sendTo('display-eyes.0', 'testNotify', message, resolve));
                assert.deepEqual(await ask({ name: 'Test', telegram: 'undefined' }), { error: 'noService' });
                assert.deepEqual(await ask({ name: 'Olaf', sayit: 'sayit.0' }), { result: 'testSent' });
                const said = await harness.states.getStateAsync('sayit.0.tts.text');
                assert.match(String(said && said.val), /^Olaf: test message/);
            });
        });
    },
});
