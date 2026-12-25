const Accessory = require('./lib/accessory');
const {addSwitchOutput, eachReceiver} = require('./lib/switch-output');

/* Channel 3 is the output's first virtual receiver and the one the module
   always published; 4 and 5 are opt-in in the editor (#329). The outlet's
   "in use" comes from the meter channel 6 for each of them. */
module.exports = class HmipPsm extends Accessory {
    init(config, node) {
        const {ccu} = node;
        eachReceiver(this, ccu, 3, (index, name, isFirst) => {
            addSwitchOutput(this, {
                type: this.option(String(index), 'type') || 'Outlet',
                plain: 'Outlet',
                dp: config.deviceAddress + ':' + index + '.STATE',
                // the first keeps the lookup it always had (the HomeKit name set in the editor, #388)
                name: isFirst ? ccu.channelNames[config.deviceAddress + ':' + index] : name,
                onPlain: (service) =>
                    service.get('OutletInUse', config.deviceAddress + ':6.POWER', (value) => value > 0),
            });
        });
    }
};
