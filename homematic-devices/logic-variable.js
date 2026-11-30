const Accessory = require('./lib/accessory');
const logic = require('./lib/logic');

/**
 * A system variable of openccu-lite's Logic addon (device var-<key>, VALUE
 * on channel :1). Opt-in in the editor; what it becomes follows the value's
 * type: a boolean a Switch or, chosen in the editor (and always when it is
 * read-only), a contact, occupancy or motion sensor; a number a temperature,
 * humidity or light sensor where its unit fits one; a list one Switch per
 * entry. Texts, and numbers HomeKit has no sensor for, are not mapped.
 */
module.exports = class LogicVariable extends Accessory {
    /** whether the variable maps to anything; the node publishes nothing otherwise */
    static supports(dev, ccu) {
        return logic.variableChoices(logic.variableShape(ccu, dev.iface, dev.description.ADDRESS)).length > 0;
    }

    init(config) {
        const iface = config.iface;
        const address = config.description.ADDRESS;
        const dp = config.deviceAddress + ':1.VALUE';
        const shape = logic.variableShape(this.ccu, iface, address);
        const choices = logic.variableChoices(shape);
        if (choices.length === 0) {
            return;
        }

        const type = logic.chosen(choices, this.option('1', 'type'));
        this.node.debug('logic variable ' + config.name + ' ' + shape.kind + ' as ' + type);

        switch (shape.kind) {
            case 'bool':
                this.bool(config, dp, type);
                break;
            case 'number':
                this.number(config, dp, type);
                break;
            default:
                this.list(config, dp, shape.entries);
        }
    }

    bool(config, dp, type) {
        const on = (value) => value === true || value === 1 || value === 'true';
        switch (type) {
            case 'ContactSensor':
                this.addService('ContactSensor', config.name).get('ContactSensorState', dp, (value) =>
                    on(value) ? 1 : 0,
                );
                break;
            case 'OccupancySensor':
                this.addService('OccupancySensor', config.name).get('OccupancyDetected', dp, (value) =>
                    on(value) ? 1 : 0,
                );
                break;
            case 'MotionSensor':
                this.addService('MotionSensor', config.name).get('MotionDetected', dp, (value) => on(value));
                break;
            default:
                this.addService('Switch', config.name)
                    .get('On', dp, (value) => on(value))
                    .set('On', dp, (value) => Boolean(value));
        }
    }

    number(config, dp, type) {
        const characteristic = {
            TemperatureSensor: 'CurrentTemperature',
            HumiditySensor: 'CurrentRelativeHumidity',
            LightSensor: 'CurrentAmbientLightLevel',
        }[type];
        const service = this.addService(type, config.name);
        if (type === 'TemperatureSensor') {
            service.setProps('CurrentTemperature', {minValue: -100, maxValue: 200});
        }

        service.get(characteristic, dp, (value) => {
            const n = Number(value);
            return Number.isFinite(n) ? n : 0;
        });
    }

    /** one Switch per entry: on while the variable holds it; switching one on writes it */
    list(config, dp, entries) {
        const [iface, channel] = dp.split('.');
        const services = [];
        const current = () => {
            const cached = this.ccu.values && this.ccu.values[dp];
            return cached ? Number(cached.value) : -1;
        };

        entries.forEach((entry, index) => {
            const service = this.addService('Switch', config.name + ' ' + entry, 'entry' + index);
            services.push(service);
            service
                .get('On', (callback) => callback(this.getError(), current() === index))
                .set('On', (value, callback) => {
                    if (!value) {
                        // an entry is switched off only by switching another one on
                        callback();
                        setTimeout(() => service.update('On', current() === index), 100).unref();
                        return;
                    }

                    this.ccu
                        .setValueQueued(iface, channel, 'VALUE', index, false, false)
                        .then(() => callback())
                        .catch(() =>
                            callback(new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)),
                        );
                });
        });

        this.subscribe(dp, (value) => {
            const index = Number(value);
            services.forEach((service, i) => service.update('On', i === index));
        });
    }
};
