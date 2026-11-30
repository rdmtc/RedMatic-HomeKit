/* openccu-lite's addon interfaces as HomeKit accessories (task 24): the
   system variables and programs of the Logic addon (interface `Logic`,
   devices `var-<key>` of type LOGIC-VARIABLE and `prg-<key>` of type
   LOGIC-PROGRAM, the datapoints on channel :1) and the alarm areas of the
   alarm addon (interface `Alarm`, devices `area-<key>` of type ALARM-AREA).
   They exist only on openccu-lite; on a classic CCU these types never
   appear.

   This file holds what the modules (logic-variable.js, logic-program.js,
   alarm-area.js) and the editor's catalogue share: which HomeKit service a
   variable can become, from its VALUE description, and the editor rows. */

/** Logic variables and programs are opt-in: a system has dozens of them */
const OPT_IN_TYPES = new Set(['LOGIC-VARIABLE', 'LOGIC-PROGRAM']);

/** the HomeKit sensor a number fits, by the variable's unit */
const NUMBER_SENSORS = [
    {units: ['°c', 'c', '° c'], type: 'TemperatureSensor'},
    {units: ['%', '% rh', '%rh'], type: 'HumiditySensor'},
    {units: ['lux', 'lx'], type: 'LightSensor'},
];

/** what a boolean variable can become; a read-only one only a sensor */
const BOOL_SWITCH = 'Switch';
const BOOL_SENSORS = ['ContactSensor', 'OccupancySensor', 'MotionSensor'];

/** a program's switches: run only, run plus its "active" flag, or the flag alone (a program that cannot run) */
const PROGRAM_RUN = 'Run';
const PROGRAM_RUN_ACTIVE = 'Run + Active';
const PROGRAM_ACTIVE = 'Active';

const OPERATION_WRITE = 2;

function isOptIn(device) {
    return Boolean(device && OPT_IN_TYPES.has(String(device.TYPE)));
}

/** the value channel's description and its VALUES paramset description of one datapoint */
function valueDescription(ccu, iface, deviceAddress, datapoint) {
    const devices = (ccu && ccu.metadata && ccu.metadata.devices && ccu.metadata.devices[iface]) || {};
    const channel = devices[deviceAddress + ':1'];
    if (!channel || typeof ccu.getParamsetDescription !== 'function') {
        return undefined;
    }

    const description = ccu.getParamsetDescription(iface, channel, 'VALUES', datapoint);
    return description && typeof description === 'object' ? description : undefined;
}

/**
 * What a Logic variable is, from its VALUE description; before the
 * description is cached, a boolean or a text is told by its value (a number
 * or a list is not: both arrive as numbers).
 * @returns {{kind: 'bool'|'number'|'list'|'string'|'unknown', writable: boolean, unit: string, entries: string[]}}
 */
function variableShape(ccu, iface, deviceAddress) {
    const description = valueDescription(ccu, iface, deviceAddress, 'VALUE');
    if (description) {
        const writable = Boolean(Number(description.OPERATIONS) & OPERATION_WRITE);
        const unit = typeof description.UNIT === 'string' ? description.UNIT : '';
        const entries = Array.isArray(description.VALUE_LIST) ? description.VALUE_LIST.map(String) : [];
        switch (description.TYPE) {
            case 'BOOL':
                return {kind: 'bool', writable, unit, entries};
            case 'FLOAT':
            case 'INTEGER':
                return {kind: 'number', writable, unit, entries};
            case 'ENUM':
                return {kind: 'list', writable, unit, entries};
            case 'STRING':
                return {kind: 'string', writable, unit, entries};
            default:
                return {kind: 'unknown', writable, unit, entries};
        }
    }

    const cached = ccu && ccu.values && ccu.values[iface + '.' + deviceAddress + ':1.VALUE'];
    const value = cached && cached.value;
    if (typeof value === 'boolean') {
        return {kind: 'bool', writable: true, unit: '', entries: []};
    }

    if (typeof value === 'string') {
        return {kind: 'string', writable: true, unit: '', entries: []};
    }

    return {kind: 'unknown', writable: false, unit: '', entries: []};
}

/** the HomeKit sensor for a number's unit, or null when HomeKit has none that fits */
function numberSensor(unit) {
    const u = String(unit || '')
        .trim()
        .toLowerCase();
    const found = NUMBER_SENSORS.find((s) => s.units.includes(u));
    return found ? found.type : null;
}

/**
 * The services a variable can become, the first one the default; an empty
 * list when it is not mapped (a text, a number without a fitting unit, a list
 * that cannot be written).
 */
function variableChoices(shape) {
    switch (shape.kind) {
        case 'bool':
            return shape.writable ? [BOOL_SWITCH, ...BOOL_SENSORS] : [...BOOL_SENSORS];
        case 'number': {
            const sensor = numberSensor(shape.unit);
            return sensor ? [sensor] : [];
        }

        case 'list':
            // one switch per entry: switching one on writes it
            return shape.writable && shape.entries.length > 0 ? ['Switch per entry'] : [];
        default:
            return [];
    }
}

/** the switches a program can have: "run" needs RUN_THEN to be writable */
function programChoices(ccu, iface, deviceAddress) {
    const runThen = valueDescription(ccu, iface, deviceAddress, 'RUN_THEN');
    const operable = !runThen || Boolean(Number(runThen.OPERATIONS) & OPERATION_WRITE);
    return operable ? [PROGRAM_RUN, PROGRAM_RUN_ACTIVE] : [PROGRAM_ACTIVE];
}

/**
 * The editor rows of a Logic device (catalogue.describeDevice's shape), or
 * null when the device is not offered.
 */
function editorRows(device, ccu, iface) {
    const address = device.ADDRESS;
    const channel = address + ':1';
    const name = (ccu.channelNames && (ccu.channelNames[channel] || ccu.channelNames[address])) || address;
    let choices;
    if (device.TYPE === 'LOGIC-VARIABLE') {
        choices = variableChoices(variableShape(ccu, iface, address));
    } else if (device.TYPE === 'LOGIC-PROGRAM') {
        choices = programChoices(ccu, iface, address);
    } else {
        return null;
    }

    if (choices.length === 0) {
        return null;
    }

    return {
        options: [],
        channels: [{address: channel, name, dropdowns: choices.length > 1 ? {type: choices} : null, fixed: true}],
    };
}

/** the stored choice of a row, or the default (the first) when it was never set or is no longer offered */
function chosen(choices, stored) {
    return choices.includes(stored) ? stored : choices[0];
}

module.exports = {
    BOOL_SWITCH,
    BOOL_SENSORS,
    PROGRAM_RUN,
    PROGRAM_RUN_ACTIVE,
    PROGRAM_ACTIVE,
    isOptIn,
    valueDescription,
    variableShape,
    variableChoices,
    numberSensor,
    programChoices,
    editorRows,
    chosen,
};
