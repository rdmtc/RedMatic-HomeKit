const Accessory = require('./lib/accessory');

/*
    An alarm area of openccu-lite's alarm addon (device area-<key> of type
    ALARM-AREA, interface `Alarm`, datapoints on channel :1) as a HomeKit
    SecuritySystem. Published automatically, like a device.

    HomeKit:                               the area's STATE:
    SecuritySystemCurrentState             0 DISARMED, 1 ARMING (exit delay),
      STAY_ARM = 0   (Zuhause)               2 ARMED_PERIMETER (Hüllschutz),
      AWAY_ARM = 1   (Abwesend)              3 ARMED_FULL (Vollschutz),
      NIGHT_ARM = 2  (not used)              4 ENTRY_DELAY, 5 TRIGGERED
      DISARMED = 3
      ALARM_TRIGGERED = 4                  ARM_LEVEL: 0 none, 1 Hüllschutz, 2 Vollschutz -
                                           the level being armed during ARMING
    Writes: STAY_ARM -> ARM 1, AWAY_ARM -> ARM 2, DISARMED -> ARM 0.

    The addon decides what a write may do. A refusal - the area's switch
    "Scharf/Unscharf über lite-rpc erlauben" is off, sensors are not in
    order, the area is armed at the other level - is answered with
    NOT_ALLOWED_IN_CURRENT_STATE, the Home app gets the real target state
    back, and the node's status says why. Panic, silence and acknowledge
    are not offered (a mis-tap would set off the siren).
*/

const STATE = {DISARMED: 0, ARMING: 1, ARMED_PERIMETER: 2, ARMED_FULL: 3, ENTRY_DELAY: 4, TRIGGERED: 5};
const HK = {STAY_ARM: 0, AWAY_ARM: 1, DISARMED: 3, ALARM_TRIGGERED: 4};
const ALARM_KIND_TAMPER = 2;

/** the switch a refused command needs, as the addon names it (de, en) */
const SWITCH_DE = 'Scharf/Unscharf über lite-rpc erlauben';
const SWITCH_EN = 'Allow arming and disarming over lite-rpc';

/** HomeKit's target state -> the value written to ARM */
const ARM_OF_TARGET = {[HK.STAY_ARM]: 1, [HK.AWAY_ARM]: 2, [HK.DISARMED]: 0};

/** ARM_LEVEL -> HomeKit's state for that level */
const TARGET_OF_LEVEL = {0: HK.DISARMED, 1: HK.STAY_ARM, 2: HK.AWAY_ARM};

/**
 * What a refused write means, from the interface's fault (the same reading
 * as node-red-contrib-ccu's alarm node).
 * @returns {{reason: 'switch'|'not-ready'|'armed'|'other', text: string}}
 */
function refusal(error) {
    const text = String((error && (error.faultString || error.message)) || error || '');
    const reason = text.replace(/^[A-Z_]+ of area-\S+: /, '');
    if (/not allowed for this source/.test(text)) {
        return {reason: 'switch', text: reason};
    }

    if (/not ready/.test(text)) {
        return {reason: 'not-ready', text: reason};
    }

    if (/armed at another level|armed at the other level|disarm first/.test(text)) {
        return {reason: 'armed', text: reason};
    }

    return {reason: 'other', text: reason};
}

const number = (value) => {
    const n = Number(value);
    return Number.isInteger(n) ? n : -1;
};

const bool = (value) => value === true || value === 1 || value === 'true';

class AlarmArea extends Accessory {
    init(config) {
        const {Characteristic} = this.hap;
        const channel = config.deviceAddress + ':1';
        this.values = {};
        // what this bridge wrote last: the target until ARM_LEVEL says otherwise (an addon without it)
        this.written = null;

        this.acc
            .getService(this.hap.Service.AccessoryInformation)
            .setCharacteristic(Characteristic.Manufacturer, 'openccu-lite');

        this.service = this.addService('SecuritySystem', config.name)
            .setProps('SecuritySystemCurrentState', {validValues: [0, 1, 3, 4]})
            .setProps('SecuritySystemTargetState', {validValues: [0, 1, 3]})
            .get('SecuritySystemCurrentState', (callback) => callback(this.getError(), this.current()))
            .get('SecuritySystemTargetState', (callback) => callback(this.getError(), this.target()))
            .get('StatusTampered', (callback) => callback(null, this.tampered()))
            .get('SecuritySystemAlarmType', (callback) => callback(null, this.alarmType()))
            .get('StatusFault', (callback) => callback(null, this.fault()))
            .set('SecuritySystemTargetState', (value, callback) => this.write(value, callback));

        for (const datapoint of ['STATE', 'ARM_LEVEL', 'ALARM', 'ALARM_KIND', 'READY']) {
            this.subscribe(channel + '.' + datapoint, (value) => {
                this.values[datapoint] = value;
                if (
                    datapoint === 'STATE' &&
                    [STATE.DISARMED, STATE.ARMED_PERIMETER, STATE.ARMED_FULL].includes(number(value))
                ) {
                    // settled: the area says the level itself again
                    this.written = null;
                }

                this.refresh();
            });
        }
    }

    /** the armed level as HomeKit's state: ARM_LEVEL, else what this bridge wrote, else the last armed state */
    level() {
        const level = number(this.values.ARM_LEVEL);
        if (level in TARGET_OF_LEVEL && this.values.ARM_LEVEL !== undefined) {
            return TARGET_OF_LEVEL[level];
        }

        if (this.written !== null) {
            return this.written;
        }

        return this.lastArmed === undefined ? HK.AWAY_ARM : this.lastArmed;
    }

    current() {
        switch (number(this.values.STATE)) {
            case STATE.ARMED_PERIMETER:
                this.lastArmed = HK.STAY_ARM;
                return HK.STAY_ARM;
            case STATE.ARMED_FULL:
                this.lastArmed = HK.AWAY_ARM;
                return HK.AWAY_ARM;
            case STATE.ENTRY_DELAY: {
                // still armed: the entry delay is the time to disarm
                const level = this.level();
                return level === HK.DISARMED ? HK.AWAY_ARM : level;
            }

            case STATE.TRIGGERED:
                return HK.ALARM_TRIGGERED;
            default:
                // DISARMED and ARMING: not armed yet
                return HK.DISARMED;
        }
    }

    target() {
        switch (number(this.values.STATE)) {
            case STATE.ARMED_PERIMETER:
                return HK.STAY_ARM;
            case STATE.ARMED_FULL:
                return HK.AWAY_ARM;
            case STATE.ARMING:
            case STATE.ENTRY_DELAY:
            case STATE.TRIGGERED:
                return this.level();
            default:
                return HK.DISARMED;
        }
    }

    tampered() {
        return number(this.values.ALARM_KIND) === ALARM_KIND_TAMPER ? 1 : 0;
    }

    alarmType() {
        return bool(this.values.ALARM) ? 1 : 0;
    }

    /** a fault while full protection would be refused: sensors are not in order */
    fault() {
        return this.values.READY === undefined || bool(this.values.READY) ? 0 : 1;
    }

    refresh() {
        this.service
            .update('SecuritySystemCurrentState', this.current())
            .update('SecuritySystemTargetState', this.target())
            .update('StatusTampered', this.tampered())
            .update('SecuritySystemAlarmType', this.alarmType())
            .update('StatusFault', this.fault());
    }

    write(value, callback) {
        const arm = ARM_OF_TARGET[value];
        if (arm === undefined) {
            callback(new this.hap.HapStatusError(this.hap.HAPStatus.INVALID_VALUE_IN_REQUEST));
            this.revert();
            return;
        }

        const [iface, address] = (this.config.deviceAddress + ':1').split('.');
        this.node.debug('set ' + this.config.name + ' ARM ' + arm);
        this.ccu
            .methodCall(iface, 'setValue', [address, 'ARM', arm])
            .then(() => {
                this.written = value;
                callback();
                if (this.node.alarmRefused === this) {
                    this.node.alarmRefused = null;
                    this.node.status({fill: 'green', shape: 'dot', text: 'connected'});
                }
            })
            .catch((error) => {
                const refused = refusal(error);
                const name = this.config.name;
                let status;
                let text;
                switch (refused.reason) {
                    case 'switch':
                        status = name + ': refused, lite-rpc switch off (Bereiche → ' + name + ' → ' + SWITCH_DE + ')';
                        text =
                            'alarm area "' +
                            name +
                            '": HomeKit may not arm or disarm it. Switch on "' +
                            SWITCH_DE +
                            '" (' +
                            SWITCH_EN +
                            ') in the alarm addon: Bereiche → ' +
                            name +
                            ' → ' +
                            SWITCH_DE +
                            '.';
                        break;
                    case 'not-ready':
                        status = name + ': refused, ' + refused.text;
                        text = 'alarm area "' + name + '" refused arming: ' + refused.text;
                        break;
                    case 'armed':
                        status = name + ': refused, armed at the other level - disarm first';
                        text = 'alarm area "' + name + '" is armed at the other level: disarm it first';
                        break;
                    default:
                        status = name + ': ' + (refused.text || 'write failed');
                        text = 'alarm area "' + name + '": ARM ' + arm + ' failed: ' + refused.text;
                }

                this.node.warn(text);
                this.node.alarmRefused = this;
                this.node.status({fill: 'red', shape: 'ring', text: status});
                callback(
                    new this.hap.HapStatusError(
                        refused.reason === 'other'
                            ? this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE
                            : this.hap.HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
                    ),
                );
                this.revert();
            });
    }

    /** give the Home app the real target state back: it shows the one it asked for until told */
    revert() {
        const timer = setTimeout(() => {
            if (this.closed) {
                return;
            }

            this.acc
                .getService(this.service.subtype)
                .getCharacteristic(this.hap.Characteristic.SecuritySystemTargetState)
                .sendEventNotification(this.target());
        }, this.node.alarmRevertMs || 100);
        timer.unref();
    }
}

module.exports = AlarmArea;
module.exports.refusal = refusal;
