/* openccu-lite's addon interfaces (task 24): the alarm addon's areas as a
   SecuritySystem, the Logic addon's system variables and programs as opt-in
   switches and sensors. Against a fake ccu-connection that carries the two
   interfaces the way node-red-contrib-ccu >= 4.14 does: devices of the
   interfaces `Alarm` and `Logic`, their VALUES descriptions, values as
   events. */

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./helpers/fixtures');
const {FakeCcu} = require('./helpers/fake-ccu');
const {createHarness, tick} = require('./helpers/harness');
const catalogue = require('../homematic-devices/lib/catalogue');
const generic = require('../homematic-devices/lib/generic');
const AlarmArea = require('../homematic-devices/alarm-area');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STATES = ['DISARMED', 'ARMING', 'ARMED_PERIMETER', 'ARMED_FULL', 'ENTRY_DELAY', 'TRIGGERED'];

/** a lite-addon-alarm area's VALUES description (Firmware 1.2) */
const AREA_VALUES = {
    STATE: {TYPE: 'ENUM', OPERATIONS: 5, VALUE_LIST: STATES},
    ARM: {TYPE: 'ENUM', OPERATIONS: 2, VALUE_LIST: ['DISARMED', 'PERIMETER', 'FULL']},
    ARM_LEVEL: {TYPE: 'ENUM', OPERATIONS: 5, VALUE_LIST: ['NONE', 'PERIMETER', 'FULL']},
    ALARM: {TYPE: 'BOOL', OPERATIONS: 5},
    ALARM_KIND: {TYPE: 'ENUM', OPERATIONS: 5, VALUE_LIST: ['NONE', 'INTRUSION', 'TAMPER', 'PANIC', 'HAZARD']},
    ALARM_SENSOR: {TYPE: 'STRING', OPERATIONS: 5},
    READY: {TYPE: 'BOOL', OPERATIONS: 5},
    OPEN_SENSORS: {TYPE: 'INTEGER', OPERATIONS: 5},
    DELAY: {TYPE: 'INTEGER', OPERATIONS: 5, UNIT: 's'},
    PREALARM: {TYPE: 'BOOL', OPERATIONS: 5},
    SILENCE: {TYPE: 'ACTION', OPERATIONS: 2},
    ACKNOWLEDGE: {TYPE: 'ACTION', OPERATIONS: 2},
    PANIC: {TYPE: 'ACTION', OPERATIONS: 2},
};

const PROGRAM_VALUES = (operable = true) => ({
    ACTIVE: {TYPE: 'BOOL', OPERATIONS: 7},
    RUN: {TYPE: 'ACTION', OPERATIONS: operable ? 2 : 0},
    RUN_THEN: {TYPE: 'ACTION', OPERATIONS: operable ? 2 : 0},
    LAST_RUN: {TYPE: 'INTEGER', OPERATIONS: 5},
});

/** device, :0 and :1 descriptions of an addon device */
function addonDevice(devices, address, type, channelType) {
    devices[address] = {
        ADDRESS: address,
        TYPE: type,
        CHILDREN: [address + ':0', address + ':1'],
        FIRMWARE: '1.2',
        VERSION: 1,
    };
    devices[address + ':0'] = {ADDRESS: address + ':0', PARENT: address, TYPE: 'MAINTENANCE', INDEX: 0};
    devices[address + ':1'] = {ADDRESS: address + ':1', PARENT: address, TYPE: channelType, INDEX: 1};
}

/**
 * A ccu-connection with the alarm addon's interface (area-haus) and Logic's
 * (variables of every kind, three programs).
 */
function liteCcu({alarm = true, logic = true} = {}) {
    const ccu = new FakeCcu({iface: 'HmIP-RF'});
    ccu.enabledIfaces = [];
    ccu.metadata.devices = {};
    const names = {};
    const name = (address, text) => {
        names[address] = text;
        names[address + ':1'] = text;
    };

    if (alarm) {
        const devices = {};
        addonDevice(devices, 'area-haus', 'ALARM-AREA', 'ALARM_AREA');
        ccu.paramsets['area-haus:1'] = AREA_VALUES;
        name('area-haus', 'Haus');
        ccu.metadata.devices.Alarm = devices;
        ccu.enabledIfaces.push('Alarm');
        ccu.ifaceStatus.Alarm = true;
    }

    if (logic) {
        const devices = {};
        const variable = (key, text, value) => {
            addonDevice(devices, 'var-' + key, 'LOGIC-VARIABLE', 'VARIABLE');
            ccu.paramsets['var-' + key + ':1'] = {VALUE: value};
            name('var-' + key, text);
        };

        variable('anwesend', 'Anwesend', {TYPE: 'BOOL', OPERATIONS: 7});
        variable('regen', 'Regen', {TYPE: 'BOOL', OPERATIONS: 5});
        variable('temp', 'Temperatur', {TYPE: 'FLOAT', OPERATIONS: 7, UNIT: '°C'});
        variable('zaehler', 'Zähler', {TYPE: 'FLOAT', OPERATIONS: 7, UNIT: 'kWh'});
        variable('modus', 'Modus', {TYPE: 'ENUM', OPERATIONS: 7, VALUE_LIST: ['Normal', 'Urlaub', 'Party']});
        variable('text', 'Text', {TYPE: 'STRING', OPERATIONS: 7});
        const program = (key, text, operable) => {
            addonDevice(devices, 'prg-' + key, 'LOGIC-PROGRAM', 'PROGRAM');
            ccu.paramsets['prg-' + key + ':1'] = PROGRAM_VALUES(operable);
            name('prg-' + key, text);
        };

        program('licht', 'Licht aus', true);
        program('heizung', 'Heizung', true);
        program('intern', 'Intern', false);
        ccu.metadata.devices.Logic = devices;
        ccu.enabledIfaces.push('Logic');
        ccu.ifaceStatus.Logic = true;
    }

    ccu.channelNames = names;
    return ccu;
}

/** create one addon device the way the node does, wait for its init */
async function create(h, ccu, iface, address, options = {}) {
    const created = h.node.createHomematicDevice({
        name: ccu.channelNames[address],
        iface,
        deviceAddress: iface + '.' + address,
        description: ccu.metadata.devices[iface][address],
        options,
    });
    clearTimeout(h.bridgeConfig.waitForAccessoriesTimer);
    await tick();
    await tick();
    clearTimeout(h.bridgeConfig.waitForAccessoriesTimer);
    return created;
}

function accessory(h, address) {
    return h.bridgeConfig.bridge.bridgedAccessories.find(
        (a) =>
            a.getService(h.hap.Service.AccessoryInformation).getCharacteristic(h.hap.Characteristic.SerialNumber)
                .value === address,
    );
}

function setChar(characteristic, value) {
    return new Promise((resolve, reject) => {
        characteristic.emit('set', value, (error) => (error ? reject(error) : resolve()));
    });
}

function getChar(characteristic) {
    return new Promise((resolve, reject) => {
        characteristic.emit('get', (error, value) => (error ? reject(error) : resolve(value)));
    });
}

/** the alarm area's SecuritySystem with its characteristics by name */
async function area(h, ccu) {
    await create(h, ccu, 'Alarm', 'area-haus');
    const acc = accessory(h, 'area-haus');
    assert.ok(acc, 'the area is an accessory');
    const service = acc.getService(h.hap.Service.SecuritySystem);
    const C = h.hap.Characteristic;
    const c = (name) => service.getCharacteristic(C[name]);
    return {acc, service, c, value: (name) => c(name).value};
}

const emit = (ccu, datapoint, value) => ccu.emitValue('Alarm.area-haus:1.' + datapoint, value);

test('the three types have modules; the generic mapping never mapped them', () => {
    const ccu = liteCcu();
    for (const [iface, address] of [
        ['Alarm', 'area-haus'],
        ['Logic', 'var-anwesend'],
        ['Logic', 'prg-licht'],
    ]) {
        const device = ccu.metadata.devices[iface][address];
        assert.equal(catalogue.hasModule(device.TYPE), true, device.TYPE);
        assert.equal(generic.plan(device, ccu, iface).supported, false, device.TYPE + ' was silently left out before');
    }
});

test('alarm area: STATE and ARM_LEVEL as current and target state', async () => {
    const ccu = liteCcu({logic: false});
    const h = createHarness(ccu);
    const a = await area(h, ccu);
    const step = async (values, current, target, what) => {
        for (const [datapoint, value] of Object.entries(values)) {
            emit(ccu, datapoint, value);
        }

        assert.equal(a.value('SecuritySystemCurrentState'), current, what + ': current');
        assert.equal(a.value('SecuritySystemTargetState'), target, what + ': target');
        assert.equal(await getChar(a.c('SecuritySystemCurrentState')), current, what + ': current (get)');
        assert.equal(await getChar(a.c('SecuritySystemTargetState')), target, what + ': target (get)');
    };

    assert.deepEqual(a.c('SecuritySystemCurrentState').props.validValues, [0, 1, 3, 4], 'no night mode');
    assert.deepEqual(a.c('SecuritySystemTargetState').props.validValues, [0, 1, 3]);
    await step({STATE: 0, ARM_LEVEL: 0}, 3, 3, 'disarmed');
    await step({STATE: 1, ARM_LEVEL: 1}, 3, 0, 'arming Hüllschutz (from a keypad)');
    await step({STATE: 2}, 0, 0, 'Hüllschutz');
    await step({STATE: 4}, 0, 0, 'entry delay at Hüllschutz: still Zuhause');
    await step({STATE: 0, ARM_LEVEL: 0}, 3, 3, 'disarmed again');
    await step({ARM_LEVEL: 2, STATE: 1}, 3, 1, 'arming Vollschutz');
    await step({STATE: 3}, 1, 1, 'Vollschutz');
    await step({STATE: 4}, 1, 1, 'entry delay: still armed');
    await step({STATE: 5, ALARM: true, ALARM_KIND: 1}, 4, 1, 'triggered');
    assert.equal(a.value('SecuritySystemAlarmType'), 1);
    assert.equal(a.value('StatusTampered'), 0);
    await step({STATE: 3}, 1, 1, 'after the alarm duration');
    assert.equal(a.value('SecuritySystemAlarmType'), 1, 'the alarm stays noted');
    await step({STATE: 0, ARM_LEVEL: 0}, 3, 3, 'disarmed');
    emit(ccu, 'ALARM_KIND', 2);
    assert.equal(a.value('StatusTampered'), 1, 'tamper');
    emit(ccu, 'ALARM', false);
    emit(ccu, 'ALARM_KIND', 0);
    assert.equal(a.value('StatusTampered'), 0);
    assert.equal(a.value('SecuritySystemAlarmType'), 0, 'acknowledged');
    emit(ccu, 'READY', false);
    assert.equal(a.value('StatusFault'), 1, 'not ready: full protection would be refused');
    emit(ccu, 'READY', true);
    assert.equal(a.value('StatusFault'), 0);
    h.cleanup();
});

test('alarm area: writes are ARM 1, 2 and 0; an addon without ARM_LEVEL keeps the target that was written', async () => {
    const ccu = liteCcu({logic: false});
    const h = createHarness(ccu);
    const a = await area(h, ccu);
    emit(ccu, 'STATE', 0);
    const writes = () => ccu.setCalls.filter((c) => c.method === 'setValue').map((c) => [c.iface, ...c.params]);

    await setChar(a.c('SecuritySystemTargetState'), 1);
    await setChar(a.c('SecuritySystemTargetState'), 0);
    await setChar(a.c('SecuritySystemTargetState'), 3);
    assert.deepEqual(writes(), [
        ['Alarm', 'area-haus:1', 'ARM', 2],
        ['Alarm', 'area-haus:1', 'ARM', 1],
        ['Alarm', 'area-haus:1', 'ARM', 0],
    ]);

    // no ARM_LEVEL (alarm addon 1.0.0-dev.1): the exit delay shows the level this bridge armed
    await setChar(a.c('SecuritySystemTargetState'), 0);
    emit(ccu, 'STATE', 1);
    assert.equal(a.value('SecuritySystemTargetState'), 0, 'arming Hüllschutz, as written');
    emit(ccu, 'STATE', 2);
    emit(ccu, 'STATE', 0);
    emit(ccu, 'STATE', 1);
    assert.equal(a.value('SecuritySystemTargetState'), 0, 'armed elsewhere: the last armed level');

    await assert.rejects(setChar(a.c('SecuritySystemTargetState'), 2), 'night mode is no target');
    h.cleanup();
});

test('alarm area: a refusal is NOT_ALLOWED_IN_CURRENT_STATE, the real target goes back, the status says why', async () => {
    const ccu = liteCcu({logic: false});
    const h = createHarness(ccu);
    h.node.alarmRevertMs = 5;
    const a = await area(h, ccu);
    emit(ccu, 'STATE', 0);
    emit(ccu, 'ARM_LEVEL', 0);
    const events = [];
    a.c('SecuritySystemTargetState').on('change', (change) => events.push(change));
    let fault = 'ARM of area-haus: not allowed for this source';
    ccu.methodCall = (iface, method, params) => {
        ccu.setCalls.push({iface, method, params});
        return Promise.reject(Object.assign(new Error(fault), {faultCode: -6, faultString: fault}));
    };

    const refused = async (target) => {
        const error = await setChar(a.c('SecuritySystemTargetState'), target).then(
            () => assert.fail('the write was taken'),
            (e) => e,
        );
        assert.ok(error instanceof h.hap.HapStatusError, String(error));
        assert.equal(error.hapStatus, h.hap.HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE);
        await wait(20);
        return h.node.statuses.at(-1);
    };

    let status = await refused(1);
    assert.equal(status.fill, 'red');
    assert.match(status.text, /Haus: refused, lite-rpc switch off/);
    assert.match(status.text, /Bereiche → Haus → Scharf\/Unscharf über lite-rpc erlauben/);
    assert.match(String(h.node.logged.warn.at(-1)[0]), /Switch on "Scharf\/Unscharf über lite-rpc erlauben"/);
    const pushed = events.filter((e) => e.reason === 'event');
    assert.equal(pushed.length, 1, 'the real target state was sent to the Home app');
    assert.equal(pushed[0].newValue, 3);

    // armed at Hüllschutz, Vollschutz asked for: the addon's rule, the Home app gets Zuhause back
    emit(ccu, 'ARM_LEVEL', 1);
    emit(ccu, 'STATE', 2);
    fault = 'ARM of area-haus: armed at another level: disarm first';
    status = await refused(1);
    assert.match(status.text, /armed at the other level/);
    assert.equal(events.filter((e) => e.reason === 'event').at(-1).newValue, 0);

    fault = 'ARM of area-haus: not ready: Fenster Küche (open)';
    emit(ccu, 'STATE', 0);
    emit(ccu, 'ARM_LEVEL', 0);
    status = await refused(1);
    assert.match(status.text, /not ready: Fenster Küche \(open\)/);

    // a write that goes through gives the node its status back
    ccu.methodCall = (iface, method, params) => {
        ccu.setCalls.push({iface, method, params});
        return Promise.resolve('');
    };

    await setChar(a.c('SecuritySystemTargetState'), 0);
    assert.deepEqual(h.node.statuses.at(-1), {fill: 'green', shape: 'dot', text: 'connected'});
    assert.equal(h.node.alarmRefused, null);
    h.cleanup();
});

test('alarm area: what a fault means', () => {
    assert.equal(AlarmArea.refusal({faultString: 'SILENCE of area-x: not allowed for this source'}).reason, 'switch');
    assert.equal(AlarmArea.refusal(new Error('ARM of area-x: not ready: Tür (open)')).text, 'not ready: Tür (open)');
    assert.equal(AlarmArea.refusal('ARM of area-x: armed at another level: disarm first').reason, 'armed');
    assert.equal(AlarmArea.refusal(new Error('ECONNREFUSED')).reason, 'other');
    assert.equal(AlarmArea.refusal(undefined).reason, 'other');
});

test('Logic variable: a boolean is a Switch by default, a sensor on choice, a read-only one only a sensor', async () => {
    const ccu = liteCcu({alarm: false});
    const h = createHarness(ccu);
    const C = h.hap.Characteristic;
    await create(h, ccu, 'Logic', 'var-anwesend');
    const sw = accessory(h, 'var-anwesend').getService(h.hap.Service.Switch);
    ccu.emitValue('Logic.var-anwesend:1.VALUE', true);
    assert.equal(sw.getCharacteristic(C.On).value, true);
    await setChar(sw.getCharacteristic(C.On), false);
    assert.deepEqual(ccu.setCalls.at(-1), {
        iface: 'Logic',
        channel: 'var-anwesend:1',
        datapoint: 'VALUE',
        value: false,
        burst: false,
        force: false,
    });

    await create(h, ccu, 'Logic', 'var-regen');
    const contact = accessory(h, 'var-regen').getService(h.hap.Service.ContactSensor);
    assert.ok(contact, 'read-only: the first sensor, never a switch');
    assert.equal(accessory(h, 'var-regen').getService(h.hap.Service.Switch), undefined);
    ccu.emitValue('Logic.var-regen:1.VALUE', true);
    assert.equal(contact.getCharacteristic(C.ContactSensorState).value, 1);
    h.cleanup();

    for (const [type, service, characteristic, expected] of [
        ['OccupancySensor', 'OccupancySensor', 'OccupancyDetected', 1],
        ['MotionSensor', 'MotionSensor', 'MotionDetected', true],
        ['ContactSensor', 'ContactSensor', 'ContactSensorState', 1],
    ]) {
        const ccu2 = liteCcu({alarm: false});
        const h2 = createHarness(ccu2);
        await create(h2, ccu2, 'Logic', 'var-anwesend', {'var-anwesend:1': {type}});
        const acc = accessory(h2, 'var-anwesend');
        assert.equal(acc.getService(h2.hap.Service.Switch), undefined, type);
        ccu2.emitValue('Logic.var-anwesend:1.VALUE', true);
        assert.equal(
            acc.getService(h2.hap.Service[service]).getCharacteristic(h2.hap.Characteristic[characteristic]).value,
            expected,
        );
        h2.cleanup();
    }
});

test('Logic variable: a number is a sensor where its unit fits, a list one switch per entry, a text nothing', async () => {
    const ccu = liteCcu({alarm: false});
    const h = createHarness(ccu);
    const C = h.hap.Characteristic;
    await create(h, ccu, 'Logic', 'var-temp');
    const temperature = accessory(h, 'var-temp').getService(h.hap.Service.TemperatureSensor);
    ccu.emitValue('Logic.var-temp:1.VALUE', 21.5);
    assert.equal(temperature.getCharacteristic(C.CurrentTemperature).value, 21.5);

    assert.equal(await create(h, ccu, 'Logic', 'var-zaehler'), undefined, 'kWh: no HomeKit sensor');
    assert.equal(accessory(h, 'var-zaehler'), undefined);
    assert.equal(await create(h, ccu, 'Logic', 'var-text'), undefined, 'a text');
    assert.equal(accessory(h, 'var-text'), undefined);
    assert.ok(h.node.logged.warn.some((w) => /not mapped to HomeKit: Text/.test(w[0])));

    await create(h, ccu, 'Logic', 'var-modus');
    const switches = accessory(h, 'var-modus').services.filter((s) => s.UUID === h.hap.Service.Switch.UUID);
    assert.deepEqual(
        switches.map((s) => s.displayName),
        ['Modus Normal', 'Modus Urlaub', 'Modus Party'],
    );
    ccu.emitValue('Logic.var-modus:1.VALUE', 1);
    assert.deepEqual(
        switches.map((s) => s.getCharacteristic(C.On).value),
        [false, true, false],
    );
    assert.equal(await getChar(switches[1].getCharacteristic(C.On)), true);
    await setChar(switches[2].getCharacteristic(C.On), true);
    assert.equal(ccu.setCalls.at(-1).value, 2, 'Party written');
    assert.equal(ccu.setCalls.at(-1).datapoint, 'VALUE');
    const before = ccu.setCalls.length;
    await setChar(switches[1].getCharacteristic(C.On), false);
    assert.equal(ccu.setCalls.length, before, 'switching the current entry off writes nothing');
    await wait(150);
    assert.equal(switches[1].getCharacteristic(C.On).value, true, 'and it is on again');
    h.cleanup();
});

test('Logic variable: before the description is cached a boolean is told by its value', async () => {
    const ccu = liteCcu({alarm: false});
    delete ccu.paramsets['var-anwesend:1'];
    delete ccu.paramsets['var-temp:1'];
    ccu.values['Logic.var-anwesend:1.VALUE'] = {value: false, stable: true};
    ccu.values['Logic.var-temp:1.VALUE'] = {value: 20, stable: true};
    const h = createHarness(ccu);
    await create(h, ccu, 'Logic', 'var-anwesend');
    assert.ok(accessory(h, 'var-anwesend').getService(h.hap.Service.Switch));
    assert.equal(await create(h, ccu, 'Logic', 'var-temp'), undefined, 'a number waits for its unit');
    h.cleanup();
});

test('Logic program: a "run" switch (RUN_THEN) that turns itself off, the "aktiv" switch on choice', async () => {
    const ccu = liteCcu({alarm: false});
    const h = createHarness(ccu);
    h.node.programSwitchMs = 30;
    const C = h.hap.Characteristic;
    await create(h, ccu, 'Logic', 'prg-licht');
    const only = accessory(h, 'prg-licht').services.filter((s) => s.UUID === h.hap.Service.Switch.UUID);
    assert.deepEqual(
        only.map((s) => s.displayName),
        ['Licht aus'],
        'run only by default',
    );
    const on = only[0].getCharacteristic(C.On);
    await setChar(on, true);
    assert.deepEqual(ccu.setCalls.at(-1), {
        iface: 'Logic',
        channel: 'prg-licht:1',
        datapoint: 'RUN_THEN',
        value: true,
        burst: false,
        force: false,
    });
    assert.equal(await getChar(on), true, 'on right after the run');
    await wait(80);
    assert.equal(on.value, false, 'off again');
    assert.equal(await getChar(on), false);
    const calls = ccu.setCalls.length;
    await setChar(on, false);
    assert.equal(ccu.setCalls.length, calls, 'switching it off does nothing');

    await create(h, ccu, 'Logic', 'prg-heizung', {'prg-heizung:1': {type: 'Run + Active'}});
    const two = accessory(h, 'prg-heizung').services.filter((s) => s.UUID === h.hap.Service.Switch.UUID);
    assert.deepEqual(
        two.map((s) => s.displayName),
        ['Heizung', 'Heizung aktiv'],
    );
    ccu.emitValue('Logic.prg-heizung:1.ACTIVE', true);
    assert.equal(two[1].getCharacteristic(C.On).value, true);
    await setChar(two[1].getCharacteristic(C.On), false);
    assert.equal(ccu.setCalls.at(-1).datapoint, 'ACTIVE');
    assert.equal(ccu.setCalls.at(-1).value, false);

    await create(h, ccu, 'Logic', 'prg-intern');
    const flag = accessory(h, 'prg-intern').services.filter((s) => s.UUID === h.hap.Service.Switch.UUID);
    assert.deepEqual(
        flag.map((s) => s.displayName),
        ['Intern'],
        'a program that cannot run: its active flag only',
    );
    ccu.emitValue('Logic.prg-intern:1.ACTIVE', true);
    assert.equal(flag[0].getCharacteristic(C.On).value, true);
    h.cleanup();
});

test('the editor: alarm areas offered like devices, variables and programs opt-in with their mapping', () => {
    const ccu = liteCcu();
    const listed = Object.fromEntries(catalogue.describeDevices(ccu).map((d) => [d.address, d]));
    assert.equal(listed['area-haus'].optIn, undefined, 'an area is published without asking');
    assert.equal(listed['area-haus'].supported, true);
    assert.equal(catalogue.isOptIn(ccu.metadata.devices.Alarm['area-haus']), false);
    for (const address of ['var-anwesend', 'var-regen', 'var-temp', 'var-modus', 'prg-licht', 'prg-intern']) {
        assert.equal(listed[address].optIn, true, address);
        assert.equal(catalogue.isOptIn(ccu.metadata.devices.Logic[address]), true);
    }

    assert.equal(listed['var-text'], undefined, 'a text is not offered');
    assert.equal(listed['var-zaehler'], undefined, 'nor a number without a sensor for its unit');
    const types = (address) => listed[address].channels[0].dropdowns && listed[address].channels[0].dropdowns.type;
    assert.deepEqual(types('var-anwesend'), ['Switch', 'ContactSensor', 'OccupancySensor', 'MotionSensor']);
    assert.deepEqual(types('var-regen'), ['ContactSensor', 'OccupancySensor', 'MotionSensor']);
    assert.equal(types('var-temp'), null, 'one choice: no dropdown');
    assert.equal(types('var-modus'), null);
    assert.deepEqual(types('prg-licht'), ['Run', 'Run + Active']);
    assert.equal(types('prg-intern'), null);
    assert.equal(listed['prg-licht'].channels[0].address, 'prg-licht:1');
    assert.equal(listed['prg-licht'].channels[0].fixed, true);
    assert.equal(listed['prg-licht'].name, 'Licht aus');
});

test('publishing: the area automatically, a variable or program only when enabled', async () => {
    const ccu = liteCcu();
    const h = createHarness(ccu);
    await new Promise((resolve) => h.node.publishDevices(resolve));
    clearTimeout(h.bridgeConfig.waitForAccessoriesTimer);
    assert.deepEqual(
        h.bridgeConfig.bridge.bridgedAccessories.map((a) => a.displayName),
        ['Haus'],
    );

    h.node.devices = {'var-anwesend': {enabled: true}, 'prg-licht': {enabled: true}, 'var-text': {enabled: true}};
    await new Promise((resolve) => h.node.publishDevices(resolve));
    clearTimeout(h.bridgeConfig.waitForAccessoriesTimer);
    assert.deepEqual(h.bridgeConfig.bridge.bridgedAccessories.map((a) => a.displayName).sort(), [
        'Anwesend',
        'Haus',
        'Licht aus',
    ]);
    h.cleanup();
});

test('an addon interface that appears after the first publish is published then', async () => {
    const ccu = fixtures.ccuFor('HmIP-BDT');
    const h = createHarness(ccu);
    h.node.readyInterval = 5;
    h.node.setStatus({ifaceStatus: {'HmIP-RF': true}});
    await wait(150);
    assert.equal(h.bridgeConfig.bridge.bridgedAccessories.length, 1, 'the radio device');

    // the alarm addon is installed: node-red-contrib-ccu adds its interface, then its devices
    const lite = liteCcu({logic: false});
    ccu.enabledIfaces.push('Alarm');
    Object.assign(ccu.channelNames, lite.channelNames);
    Object.assign(ccu.paramsets, lite.paramsets);
    h.node.setStatus({ifaceStatus: {'HmIP-RF': true, Alarm: false}});
    h.node.setStatus({ifaceStatus: {'HmIP-RF': true, Alarm: true}});
    await wait(40);
    assert.equal(h.bridgeConfig.bridge.bridgedAccessories.length, 1, 'no devices yet: waiting');
    ccu.metadata.devices.Alarm = lite.metadata.devices.Alarm;
    await wait(200);
    assert.deepEqual(h.bridgeConfig.bridge.bridgedAccessories.map((a) => a.displayName).slice(1), ['Haus']);
    assert.ok(h.node.logged.log.some((l) => /new interface Alarm/.test(l[0])));

    // the next status report publishes nothing twice
    h.node.setStatus({ifaceStatus: {'HmIP-RF': true, Alarm: true}});
    await wait(100);
    assert.equal(h.bridgeConfig.bridge.bridgedAccessories.length, 2);
    clearTimeout(h.node.readyTimer);
    h.cleanup();
});
