/* #329: the HmIP switch actuators with one output publish its first virtual
   receiver only (HmIP-BSM channel 4, …). The second and third are opt-in in
   the editor now, the first can be unchecked, and nothing changes for an
   existing pairing: test/fixtures/receivers.golden.json is the output of the
   4.3.1 modules (accessory ids, services, subtypes, names, characteristics,
   subscriptions) for the default and for every type chosen for the first
   receiver, recorded before the change; it must stay identical (D-4). */

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fixtures = require('./helpers/fixtures');
const {createHarness, tick} = require('./helpers/harness');
const catalogue = require('../homematic-devices/lib/catalogue');

const FIRST = {
    'HmIP-BSM': 4,
    'HmIP-BSL': 4,
    'HmIP-FSM16': 2,
    'HMIP-PSM': 3,
    'HMIP-PS': 3,
    'HmIP-PCBS': 3,
    'HmIP-PCBS-BAT': 3,
    'HmIP-PCBS2': 4,
};
const TYPES = ['Switch', 'Outlet', 'Lightbulb', 'Fan', 'Valve', 'ValveIrrigation', undefined];

async function build(type, options = () => ({}), more) {
    const ccu = fixtures.ccuFor(type);
    if (more) {
        more(ccu);
    }

    const h = createHarness(ccu);
    await h.create(options(ccu));
    await tick();
    return {ccu, h};
}

function structure(h) {
    return h.bridgeConfig.bridge.bridgedAccessories.map((a) => ({
        id: a.UUID,
        name: a.displayName,
        services: a.services.map((s) => ({
            type: s.constructor.name,
            subtype: s.subtype,
            name: s.displayName,
            chars: s.characteristics.map((c) => c.displayName + '=' + JSON.stringify(c.value)),
        })),
    }));
}

/** [type, subtype, name] of the services other than AccessoryInformation */
function services(h) {
    const [acc] = h.bridgeConfig.bridge.bridgedAccessories;
    return acc.services
        .filter((s) => s.UUID !== h.hap.Service.AccessoryInformation.UUID)
        .map((s) => [s.constructor.name, s.subtype, s.displayName]);
}

function write(h, hapService, characteristic, value) {
    return new Promise((resolve, reject) => {
        hapService.getCharacteristic(h.hap.Characteristic[characteristic]).emit('set', value, (e) => {
            if (e) {
                reject(e);
            } else {
                resolve();
            }
        });
    });
}

test('the first receiver is published exactly as before, for every type chosen for it (golden file)', async () => {
    const file = path.join(__dirname, 'fixtures', 'receivers.golden.json');
    const out = {};
    for (const type of Object.keys(FIRST)) {
        for (const t of TYPES) {
            const {ccu, h} = await build(type, (c) => (t ? {[c.address + ':' + FIRST[type]]: {type: t}} : {}));
            out[type + '/' + t] = structure(h);
            out[type + '/' + t + '/subs'] = ccu.subscriptions.map((s) => s.filter.datapointName).sort();
            h.cleanup();
        }
    }

    if (process.env.UPDATE_SNAPSHOT || !fs.existsSync(file)) {
        fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
    }

    assert.deepEqual(JSON.parse(JSON.stringify(out)), JSON.parse(fs.readFileSync(file, 'utf8')));
});

test('HmIP-BSM: channels 5 and 6 opt-in, each its own Lightbulb, written to its own channel (#329)', async () => {
    const {ccu, h} = await build('HmIP-BSM', (c) => ({
        [c.address + ':5']: {enabled: true},
        [c.address + ':6']: {enabled: true},
    }));
    const a = ccu.address;
    assert.deepEqual(services(h), [
        ['Lightbulb', '0', 'HmIP-BSM'],
        ['Lightbulb', '1', 'HmIP-BSM 5'],
        ['Lightbulb', '2', 'HmIP-BSM 6'],
    ]);
    const acc = h.bridgeConfig.bridge.bridgedAccessories[0];
    await write(h, acc.getServiceById(h.hap.Service.Lightbulb, '2'), 'On', true);
    assert.deepEqual(ccu.setCalls.at(-1), {
        iface: 'HmIP-RF',
        channel: a + ':6',
        datapoint: 'STATE',
        value: true,
        burst: false,
        force: false,
    });
    await write(h, acc.getServiceById(h.hap.Service.Lightbulb, '0'), 'On', false);
    assert.equal(ccu.setCalls.at(-1).channel, a + ':4');
    h.cleanup();
});

test('HmIP-BSM: channel 4 unchecked, 6 enabled: only 6, with its own subtype (#329)', async () => {
    const {h} = await build('HmIP-BSM', (c) => ({
        [c.address + ':4']: {disabled: true},
        [c.address + ':6']: {enabled: true},
    }));
    assert.deepEqual(services(h), [['Lightbulb', '2', 'HmIP-BSM 6']]);
    h.cleanup();
});

test('HmIP-BSL: the switch receivers 5 and 6 opt-in (#329)', async () => {
    const {h} = await build('HmIP-BSL', (c) => ({[c.address + ':5']: {enabled: true}}));
    assert.deepEqual(services(h), [
        ['Switch', '0', 'HmIP-BSL'],
        ['Switch', '1', 'HmIP-BSL 5'],
    ]);
    h.cleanup();
});

test('HmIP-PSM: receivers 4 and 5 with their own type; the outlet keeps "in use" from the meter (#329)', async () => {
    const {ccu, h} = await build('HMIP-PSM', (c) => ({
        [c.address + ':4']: {enabled: true, type: 'Lightbulb'},
        [c.address + ':5']: {enabled: true},
    }));
    const kinds = services(h).map(([type, subtype]) => [type, subtype]);
    assert.deepEqual(kinds, [
        ['Outlet', '0'],
        ['Lightbulb', 'Lightbulb1'],
        ['Outlet', '2'],
    ]);
    const subs = ccu.subscriptions.map((s) => s.filter.datapointName);
    assert.equal(subs.filter((d) => d.endsWith(':6.POWER')).length, 2, 'OutletInUse on both outlets');
    const lamp = h.bridgeConfig.bridge.bridgedAccessories[0].getServiceById(h.hap.Service.Lightbulb, 'Lightbulb1');
    await write(h, lamp, 'On', true);
    assert.equal(ccu.setCalls.at(-1).channel, ccu.address + ':4');
    h.cleanup();
});

test('HmIP-FSM16: receivers 3 and 4 opt-in, Outlet by default like the first (#329)', async () => {
    const {h} = await build('HmIP-FSM16', (c) => ({
        [c.address + ':3']: {enabled: true},
        [c.address + ':4']: {enabled: true, type: 'Valve'},
    }));
    assert.deepEqual(
        services(h).map(([type, subtype]) => [type, subtype]),
        [
            ['Outlet', 'Outlet0'],
            ['Outlet', 'Outlet1'],
            ['Valve', 'Valve2'],
        ],
    );
    h.cleanup();
});

test('HmIP-PCBS-BAT: an extra receiver comes after the battery, which keeps its subtype (#329)', async () => {
    const {h} = await build('HmIP-PCBS-BAT', (c) => ({[c.address + ':5']: {enabled: true}}));
    assert.deepEqual(
        services(h).map(([type, subtype]) => [type, subtype]),
        [
            ['Switch', '0'],
            ['Battery', '1'],
            ['Switch', '3'],
        ],
    );
    h.cleanup();
});

test('HmIP-PCBS2: both outputs keep services 0 and 1, the extra receivers follow (#329)', async () => {
    const {h} = await build('HmIP-PCBS2', (c) => ({
        [c.address + ':4']: {disabled: true},
        [c.address + ':9']: {enabled: true},
    }));
    assert.deepEqual(
        services(h).map(([type, subtype]) => [type, subtype]),
        [
            ['Switch', '1'],
            ['Switch', '4'],
        ],
    );
    h.cleanup();
});

test('the editor offers the three receivers per output: the first checked, the others opt-in (#329)', () => {
    const rows = (type) => {
        const raw = fixtures.load(type);
        const dev = raw.device.find((d) => !d.PARENT);
        return catalogue
            .describeDevice(dev)
            .channels.map((c) => [c.address.split(':')[1], Boolean(c.virtual), Boolean(c.fixed), Boolean(c.dropdowns)]);
    };

    assert.deepEqual(rows('HmIP-BSM'), [
        ['4', false, false, false],
        ['5', true, false, false],
        ['6', true, false, false],
    ]);
    assert.deepEqual(
        rows('HmIP-BSL').map((r) => r[0]),
        ['4', '5', '6'],
    );
    assert.deepEqual(rows('HMIP-PSM'), [
        ['3', false, false, true],
        ['4', true, false, true],
        ['5', true, false, true],
    ]);
    assert.deepEqual(
        rows('HmIP-FSM16').map((r) => r[0]),
        ['2', '3', '4'],
    );
    assert.deepEqual(
        rows('HMIP-PS').map((r) => r[0]),
        ['3', '4', '5'],
    );
    assert.deepEqual(
        rows('HmIP-PCBS').map((r) => r[0]),
        ['3', '4', '5'],
    );
    assert.deepEqual(
        rows('HmIP-PCBS-BAT').map((r) => r[0]),
        ['3', '4', '5'],
    );
    assert.deepEqual(
        rows('HmIP-PCBS2').map((r) => r[0]),
        ['4', '5', '6', '8', '9', '10'],
    );
    for (const alias of ['HmIP-PSM-CH', 'HmIP-PSM-IT', 'HmIP-PSM-PE', 'HmIP-PSM-UK']) {
        const d = catalogue.describeDevice({TYPE: alias, ADDRESS: 'X', CHILDREN: []});
        assert.deepEqual(
            d.channels.map((c) => c.address),
            ['X:3', 'X:4', 'X:5'],
            alias + ' had no editor rows at all',
        );
    }
});
