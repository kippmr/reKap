import path from 'node:path';

import type {ValidateFunction} from 'ajv';
import Store from 'electron-store';

import Ajv, {type Schema} from '../utils/ajv';
import type {Service} from './service';

export type ConfigValidator = {
  title: string;
  description?: string;
  config: Record<string, Schema>;
  validate: ValidateFunction;
};

export default class PluginConfig extends Store {
  servicesWithNoConfig: Service[];
  validators: ConfigValidator[];

  constructor(name: string, services: Service[]) {
    // The name is the file name of the store: it must stay inside the config directory
    if (path.basename(name) !== name || name === '..' || name === '.') {
      throw new Error(`Invalid plugin name “${name}”`);
    }

    const defaults = {};

    const validators = services
      .filter(({config}) => Boolean(config))
      .map(service => {
        const config = service.config as Record<string, Schema>;
        const schema: Record<string, unknown> = {};
        const requiredKeys = [];

        for (const key of Object.keys(config)) {
          if (!config[key].title) {
            throw new Error('Config schema items should have a `title`');
          }

          const {required, ...rest} = config[key];

          if (required) {
            requiredKeys.push(key);
          }

          schema[key] = rest;
        }

        // Plugin schemas were written for older Ajv versions: stay lenient about unknown
        // keywords and formats instead of refusing to load the plugin.
        const ajv = new Ajv({
          useDefaults: true,
          allErrors: true,
          strict: false,
          logger: false,
        });

        const validator = ajv.compile({
          type: 'object',
          properties: schema,
          required: requiredKeys,
        });

        validator(defaults);
        return {
          validate: validator,
          title: service.title,
          description: service.configDescription,
          config,
        };
      });

    super({
      name,
      cwd: 'plugins',
      defaults,
    });

    this.servicesWithNoConfig = services.filter(({config}) => !config);
    this.validators = validators;
  }

  get isValid() {
    return this.validators.every(validator => validator.validate(this.store));
  }

  get validServices() {
    return [...this.validators.filter(validator => validator.validate(this.store)), ...this.servicesWithNoConfig].map(
      service => service.title,
    );
  }
}
