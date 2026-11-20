import {Ajv, type Options} from 'ajv';
import type {Except} from 'type-fest';

export type Schema = Except<Record<string, any>, 'required'> & {
  required?: boolean;
  customType?: string;
};

const hexColorValidator = () => ({
  type: 'string',
  pattern: /^((0x)|#)([\dA-Fa-f]{8}|[\dA-Fa-f]{6})$/.source,
});

const keyboardShortcutValidator = () => ({
  type: 'string',
});

const validators = new Map<string, (parentSchema: Record<string, unknown>) => Record<string, unknown>>([
  ['hexColor', hexColorValidator],
  ['keyboardShortcut', keyboardShortcutValidator],
]);

export default class CustomAjv extends Ajv {
  constructor(options: Options) {
    super(options);

    this.addKeyword({
      keyword: 'customType',
      macro(schema: string, parentSchema: Record<string, unknown>) {
        const validator = validators.get(schema);

        if (!validator) {
          throw new Error(`No custom type found for ${schema}`);
        }

        return validator(parentSchema);
      },
      metaSchema: {
        type: 'string',
        enum: [...validators.keys()],
      },
    });
  }
}
