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
                    native: { devices: [{ name: 'Test', ip: `127.0.0.1:${port}` }], interval: 5 },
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
                assert.ok(dev.posts.some(p => p.path === '/nicken'), 'nod command sent');
                const b = await get('eyes.brightness');
                assert.equal(b.val, 255);
                assert.equal(b.ack, true);
                assert.equal((await get('actions.nod')).ack, true);
            });
        });
    },
});
