import {clsx} from 'clsx';
import type {PluginConfigValidator} from 'common/bridge';
import Linkify from 'linkify-react';
import React, {type ChangeEvent} from 'react';

import {OpenOnGithubIcon, OpenConfigIcon} from '../../vectors';
import Item, {linkifyOptions} from '../preferences/item';
import ColorPicker from '../preferences/item/color-picker';
import Select from '../preferences/item/select';
import Switch from '../preferences/item/switch';
import ShortcutInput from '../preferences/shortcut-input';

import styles from './tab.module.css';

const horizontalTypes = new Set(['boolean', 'hexColor']);

type ConfigInputProps = {
  name: string;
  type: string;
  schema: Record<string, any>;
  // The value type depends on the JSON schema of the key
  value: any;
  onChange: (key: string, value: unknown) => void;
  hasErrors: boolean;
};

const ConfigInput = ({name, type, schema, value, onChange, hasErrors}: ConfigInputProps) => {
  if (type === 'keyboardShortcut') {
    return (
      <div className={styles.shortcut}>
        <ShortcutInput tabIndex={0} shortcut={value} onChange={value => onChange(name, value)} />
      </div>
    );
  }

  if (type === 'hexColor') {
    return <ColorPicker value={value} hasErrors={hasErrors} onChange={value => onChange(name, value)} />;
  }

  if (type === 'select') {
    const options = (schema.enum as unknown[]).map(value => ({label: value as string, value}));

    if (options.every(option => option.value !== value)) {
      const newValue = options[0] && options[0].value;
      // Not during render: the store notifies its subscribers synchronously
      queueMicrotask(() => onChange(name, newValue));
      return (
        <Select full tabIndex={0} options={options} selected={newValue} onSelect={value => onChange(name, value)} />
      );
    }

    return <Select full tabIndex={0} options={options} selected={value} onSelect={value => onChange(name, value)} />;
  }

  if (type === 'boolean') {
    return <Switch tabIndex={0} checked={value} onClick={() => onChange(name, !value)} />;
  }

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = type === 'number' ? Number.parseFloat(event.target.value) : event.currentTarget.value;
    onChange(name, value);
  };

  return (
    <div className={styles.inputWrapper}>
      <input
        className={clsx(styles.textInput, {[styles.hasErrors]: hasErrors})}
        value={value || ''}
        type={type === 'number' ? 'number' : 'text'}
        onChange={handleChange}
      />
    </div>
  );
};

type TabProps = {
  validator: PluginConfigValidator;
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  openConfig: () => void;
  viewOnGithub: () => void;
  serviceTitle?: string;
};

export default class Tab extends React.Component<TabProps> {
  override render() {
    const {validator, values, onChange, openConfig, viewOnGithub, serviceTitle} = this.props;

    const {config, errors, description} = validator;
    const allErrors = errors || [];

    return (
      <div className={styles.container}>
        {description && (
          <div className={styles.description}>
            <Linkify options={linkifyOptions}>{description}</Linkify>
          </div>
        )}
        {Object.keys(config).map(key => {
          const schema = config[key];
          const type = schema.customType || (schema.enum ? 'select' : schema.type);
          const itemErrors = allErrors
            .filter(({dataPath}) => dataPath === `.${key}` || dataPath.startsWith(`.${key}.`))
            .map(({message}) => `This ${message}`);

          return (
            <Item
              key={key}
              small
              title={schema.title}
              subtitle={schema.description}
              vertical={!horizontalTypes.has(type)}
              errors={itemErrors}
            >
              <ConfigInput
                hasErrors={itemErrors.length > 0}
                name={key}
                type={type}
                schema={schema}
                value={values[key]}
                onChange={onChange}
              />
            </Item>
          );
        })}
        {!serviceTitle && (
          <Item subtitle="Open config file" onClick={openConfig}>
            <div className={styles.iconContainer}>
              <OpenConfigIcon fill="var(--rekap)" hoverFill="var(--rekap)" onClick={openConfig} />
            </div>
          </Item>
        )}
        <Item last subtitle="View plugin on GitHub" onClick={viewOnGithub}>
          <div className={styles.iconContainer}>
            <OpenOnGithubIcon size="20px" fill="var(--rekap)" hoverFill="var(--rekap)" onClick={viewOnGithub} />
          </div>
        </Item>
      </div>
    );
  }
}
