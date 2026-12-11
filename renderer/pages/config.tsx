import type {PluginConfigValidator} from 'common/bridge';
import {useEffect, useState} from 'react';

import Field from '../components/config/field';
import {Form, LinkedText, PushButton, Section, SegmentedControl, Sheet} from '../components/native';
import ConfigContainer from '../containers/config';
import {useSelector} from '../utils/store';

const configContainer = new ConfigContainer();

// `rekap-plugin-example` and `@someone/rekap-example` are both “example”
const prettify = (pluginName: string) => pluginName.replace(/^(@[^/]+\/)?(rekap-)?(plugin-)?/, '');

// The validation errors of one key, or of something inside it
const getErrors = ({errors}: PluginConfigValidator, key: string) =>
  (errors ?? [])
    .filter(({dataPath}) => dataPath === `.${key}` || dataPath.startsWith(`.${key}.`))
    .map(({message}) => `This ${message}`);

/**
The settings of a plugin, or of one of its share services when opened from an editor. A sheet of the preferences or editor window.
*/
const ConfigPage = () => {
  // What this window was opened for (was the `plugin` / `edit-service` messages)
  const [target] = useState(() => globalThis.rekap.pluginConfig.getTarget());
  const {
    validators,
    values = {},
    selectedTab,
  } = useSelector(configContainer, state => ({
    validators: state.validators,
    values: state.values,
    selectedTab: state.selectedTab,
  }));

  useEffect(() => {
    if (target) {
      configContainer.load(target).then(async () => globalThis.rekap.window.ready());
    }
  }, [target]);

  if (!target || !validators) {
    return null;
  }

  const validator = validators[selectedTab] ?? validators[0];

  return (
    <Sheet
      title={target.serviceTitle ?? prettify(target.pluginName)}
      subtitle={target.serviceTitle ? prettify(target.pluginName) : 'Plugin settings'}
      navigation={
        // A plugin has one set of settings per share service
        validators.length > 1 && (
          <SegmentedControl
            label="Service"
            segments={validators.map((validator, index) => ({value: String(index), label: validator.title}))}
            value={String(selectedTab)}
            onChange={index => {
              configContainer.selectTab(Number(index));
            }}
          />
        )
      }
      actions={
        <>
          {/* The file holds the settings of every service, an editor only shows one of them */}
          {!target.serviceTitle && <PushButton onClick={configContainer.openConfig}>Open Config File</PushButton>}
          <PushButton onClick={configContainer.viewOnGithub}>Plugin Page</PushButton>
        </>
      }
      confirmation={
        <PushButton variant="prominent" onClick={configContainer.closeWindow}>
          Done
        </PushButton>
      }
    >
      {validator && (
        <Form introduction={validator.description && <LinkedText>{validator.description}</LinkedText>}>
          <Section>
            {(validator.keys ?? Object.keys(validator.config))
              .map(key => [key, validator.config[key] ?? {}] as const)
              .map(([key, schema]) => (
                <Field
                  key={key}
                  name={key}
                  schema={schema}
                  value={values[key]}
                  errors={getErrors(validator, key)}
                  onChange={configContainer.onChange}
                />
              ))}
          </Section>
        </Form>
      )}
    </Sheet>
  );
};

export default ConfigPage;
