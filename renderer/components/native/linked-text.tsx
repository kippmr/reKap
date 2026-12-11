import Linkify from 'linkify-react';

import {LinkButton} from './controls';

// Links found in text open in the default browser, through the bridge
const options = {
  render: ({attributes: {href}, content}: {attributes: Record<string, any>; content: string}) => (
    <LinkButton
      title={href}
      onClick={() => {
        globalThis.rekap.shell.openExternal(href);
      }}
    >
      {content}
    </LinkButton>
  ),
};

type LinkedTextProps = {
  children: string;
};

/**
Text that someone else wrote (a plugin's description of a setting), with the addresses in it as links.
*/
const LinkedText = ({children}: LinkedTextProps) => <Linkify options={options}>{children}</Linkify>;

export default LinkedText;
