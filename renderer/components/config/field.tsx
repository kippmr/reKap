import {useEffect} from 'react';

import {ColorWell, LinkedText, PopUpButton, Row, Switch, TextField} from '../native';
import ShortcutInput from '../preferences/shortcut-input';

// The JSON schema of one config key, as the plugin wrote it
type FieldSchema = Record<string, any>;

const fieldKinds = ['boolean', 'select', 'hexColor', 'keyboardShortcut', 'number', 'text'] as const;

export type FieldKind = (typeof fieldKinds)[number];

/**
Which control edits a config key: `customType` is what plugins use for the controls JSON schema has no type for.
*/
export const getFieldKind = (schema: FieldSchema): FieldKind => {
  const type: unknown = schema.customType ?? (schema.enum ? 'select' : schema.type);

  // Strings, and whatever else a plugin came up with, are edited as text
  return fieldKinds.find(kind => kind === type) ?? 'text';
};

type FieldProps = {
  name: string;
  schema: FieldSchema;
  // Its type depends on the schema of the key
  value: unknown;
  // What validation said about the value
  errors: string[];
  // `undefined` removes the key
  onChange: (key: string, value: unknown) => void;
};

type SelectFieldProps = Pick<FieldProps, 'name' | 'schema' | 'value' | 'onChange'>;

const SelectField = ({name, schema, value, onChange}: SelectFieldProps) => {
  const options = (schema.enum as unknown[]).map(option => ({label: String(option), value: option}));
  const isKnown = options.some(option => option.value === value);
  const fallback = options[0]?.value;

  // A value that is not one of the options (the plugin changed them) becomes the first one
  useEffect(() => {
    if (!isKnown && fallback !== undefined) {
      onChange(name, fallback);
    }
  }, [isKnown, fallback, name, onChange]);

  return (
    <PopUpButton
      label={schema.title}
      options={options}
      value={isKnown ? value : fallback}
      onChange={option => {
        onChange(name, option);
      }}
    />
  );
};

/**
One setting of a plugin, as a row of a `Section`.
*/
const Field = ({name, schema, value, errors, onChange}: FieldProps) => {
  const kind = getFieldKind(schema);
  const invalid = errors.length > 0;
  const label: string = schema.title ?? name;
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';

  const control =
    kind === 'boolean' ? (
      <Switch
        label={label}
        checked={Boolean(value)}
        onChange={checked => {
          onChange(name, checked);
        }}
      />
    ) : kind === 'select' ? (
      <SelectField name={name} schema={schema} value={value} onChange={onChange} />
    ) : kind === 'hexColor' ? (
      <ColorWell
        label={label}
        value={text}
        invalid={invalid}
        onChange={color => {
          onChange(name, color);
        }}
      />
    ) : kind === 'keyboardShortcut' ? (
      <ShortcutInput
        tabIndex={0}
        shortcut={typeof value === 'string' ? value : undefined}
        onChange={shortcut => {
          onChange(name, shortcut);
        }}
      />
    ) : kind === 'number' ? (
      <TextField
        type="number"
        width="short"
        label={label}
        value={text}
        invalid={invalid}
        onChange={number => {
          // An emptied field removes the key, so the plugin's default applies again
          onChange(name, number === '' ? undefined : Number.parseFloat(number));
        }}
      />
    ) : (
      <TextField
        label={label}
        value={text}
        invalid={invalid}
        onChange={string => {
          onChange(name, string);
        }}
      />
    );

  return (
    <Row
      stacked={kind === 'text'}
      label={label}
      description={typeof schema.description === 'string' ? <LinkedText>{schema.description}</LinkedText> : undefined}
      error={invalid ? errors.map(error => <div key={error}>{error}</div>) : undefined}
    >
      {control}
    </Row>
  );
};

export default Field;
