const Accessory = require('./lib/accessory');

/* Two outputs, each with three virtual receivers: 4…6 and 8…10. Channels 4
   and 8 are the ones the module always published (services 0 and 1); the
   others are opt-in in the editor (#329) and come after them. */
module.exports = class HmipPcbs2 extends Accessory {
    init(config, node) {
        const {ccu} = node;
        const output = (index) => {
            const dp = config.deviceAddress + ':' + index + '.STATE';
            this.addService('Switch', ccu.channelNames[config.description.ADDRESS + ':' + index])
                .get('On', dp)
                .set('On', dp);
        };

        for (const index of [4, 8]) {
            if (this.receiverOn(index, true)) {
                output(index);
            } else {
                this.skipService();
            }
        }

        for (const index of [5, 6, 9, 10]) {
            if (this.receiverOn(index)) {
                output(index);
            } else {
                this.skipService();
            }
        }
    }
};
