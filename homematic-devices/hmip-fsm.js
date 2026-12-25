const Accessory = require('./lib/accessory');
const {addSwitchOutput, eachReceiver} = require('./lib/switch-output');

/* Channel 2 is the output's first virtual receiver and the one the module
   always published; 3 and 4 are opt-in in the editor (#329). */
module.exports = class HmipFsm extends Accessory {
    init(config, node) {
        const {ccu} = node;
        eachReceiver(this, ccu, 2, (index, name, isFirst) => {
            addSwitchOutput(this, {
                type: this.option(String(index), 'type') || 'Outlet',
                plain: 'Switch',
                dp: config.deviceAddress + ':' + index + '.STATE',
                // the first keeps the lookup it always had (the HomeKit name set in the editor, #388)
                name: isFirst ? ccu.channelNames[config.deviceAddress + ':' + index] : name,
            });
        });
    }
};
