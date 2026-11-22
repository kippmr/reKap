import Svg, {type SvgProps} from './svg';

const PauseIcon = (props: SvgProps) => (
  <Svg {...props}>
    <path d="M14,19H18V5H14M6,19H10V5H6V19Z" />
  </Svg>
);

export default PauseIcon;
