const Accessory = require('./lib/accessory');

/* Channel 3 is the output's first virtual receiver and the one the module
   always published (named like the device); 4 and 5 are opt-in in the
   editor (#329) and come after the battery, which keeps its subtype. */
module.exports = class HmipPcbsBat extends Accessory {
    init(config, node) {
        const {ccu} = node;
        const output = (index, name) => {
            const dp = config.deviceAddress + ':' + index + '.STATE';
            this.addService('Switch', name).get('On', dp).set('On', dp);
        };

        if (this.receiverOn(3, true)) {
            output(3, config.name);
        } else {
            this.skipService();
        }

        this.addService('Battery', config.name)
            .get('StatusLowBattery', config.deviceAddress + ':0.LOW_BAT', (value, c) => {
                return value ? c.BATTERY_LEVEL_LOW : c.BATTERY_LEVEL_NORMAL;
            })
            .get('BatteryLevel', config.deviceAddress + ':0.OPERATING_VOLTAGE', this.percent)
            .update('ChargingState', 2);

        for (const index of [4, 5]) {
            if (this.receiverOn(index)) {
                output(index, ccu.channelNames[config.description.ADDRESS + ':' + index]);
            } else {
                this.skipService();
            }
        }
    }
};
