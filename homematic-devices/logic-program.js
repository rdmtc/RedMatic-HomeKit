const Accessory = require('./lib/accessory');
const logic = require('./lib/logic');

/** how long the "run" switch stays on after a run, in ms */
const RUN_SWITCH_MS = 1000;

/**
 * A program of openccu-lite's Logic addon (device prg-<key>, channel :1:
 * ACTIVE, RUN, RUN_THEN, LAST_RUN). Opt-in in the editor. A Switch named
 * after the program runs it - RUN_THEN, its first "then" without the
 * conditions, as the CCU's "start" and node-red-contrib-ccu's program node
 * do - and turns itself off after a second; chosen in the editor, a second
 * Switch "<name> aktiv" follows and sets ACTIVE. A program that cannot be
 * run has the "aktiv" switch only.
 */
module.exports = class LogicProgram extends Accessory {
    init(config) {
        const choices = logic.programChoices(this.ccu, config.iface, config.description.ADDRESS);
        const type = logic.chosen(choices, this.option('1', 'type'));
        const channel = config.deviceAddress + ':1';
        const [iface, address] = channel.split('.');
        this.node.debug('logic program ' + config.name + ' as ' + type);

        if (type !== logic.PROGRAM_ACTIVE) {
            const run = this.addService('Switch', config.name, 'run');
            let timer;
            run.get('On', (callback) => callback(this.getError(), Boolean(timer))).set('On', (value, callback) => {
                if (!value) {
                    callback();
                    return;
                }

                this.ccu
                    .setValueQueued(iface, address, 'RUN_THEN', true, false, false)
                    .then(() => {
                        callback();
                        clearTimeout(timer);
                        timer = setTimeout(() => {
                            timer = null;
                            if (!this.closed) {
                                run.update('On', false);
                            }
                        }, this.node.programSwitchMs || RUN_SWITCH_MS);
                        timer.unref();
                    })
                    .catch(() => {
                        callback(new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE));
                    });
            });
            this.node.on('close', () => clearTimeout(timer));
        }

        if (type !== logic.PROGRAM_RUN) {
            const name = type === logic.PROGRAM_ACTIVE ? config.name : config.name + ' aktiv';
            this.addService('Switch', name, 'active')
                .get('On', channel + '.ACTIVE', (value) => value === true || value === 1 || value === 'true')
                .set('On', channel + '.ACTIVE', (value) => Boolean(value));
        }
    }
};
