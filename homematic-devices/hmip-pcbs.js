const Accessory = require('./lib/accessory');
const {eachReceiver} = require('./lib/switch-output');

/* Channel 3 is the output's first virtual receiver and the one the module
   always published (named like the device); 4 and 5 are opt-in in the
   editor (#329). */
module.exports = class HmipPcbs extends Accessory {
    init(config, node) {
        eachReceiver(this, node.ccu, 3, (index, name, isFirst) => {
            const dp = config.deviceAddress + ':' + index + '.STATE';
            this.addService('Switch', isFirst ? config.name : name)
                .get('On', dp)
                .set('On', dp);
        });
    }
};
