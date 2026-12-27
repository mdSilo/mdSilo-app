// cut into halves in the file: with a CSS mask the image was not drawn in the
// sticky bar of the library, in the WebView of the Android emulator
import logo from "@/asset/logo-halves.svg";

type Props = {
  width?: number;
  height?: number;
  className?: string;
  wrapperClassName?: string;
};

export default function Logo(props: Props) {
  const {
    width = 32,
    height = 32,
    className = "rounded-sm",
    wrapperClassName = "text-center p-2",
  } = props;
  return (
    <div className={wrapperClassName}>
      <img
        src={logo}
        width={width}
        height={height}
        alt="mdSilo"
        className={className}
      />
    </div>
  );
}
