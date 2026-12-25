const Accessory = require('./lib/accessory');

/* Channel 4 is the first virtual receiver of the switch output and the one
   the module always published (service 0, named like the device); 5 and 6
   are opt-in in the editor (#329). Every receiver keeps its own subtype number. */
module.exports = class HmipBsl extends Accessory {
    init(config, node) {
        const {ccu} = node;
        for (const index of [4, 5, 6]) {
            const first = index === 4;
            if (!this.receiverOn(index, first)) {
                this.skipService();
                continue;
            }

            const dp = config.deviceAddress + ':' + index + '.STATE';
            const name = first ? config.name : ccu.channelNames[config.description.ADDRESS + ':' + index];
            this.addService('Switch', name).get('On', dp).set('On', dp);
        }
    }
};
