import {
  useState,
  ReactNode,
  MouseEventHandler,
  useRef,
  useCallback,
} from "react";
import { usePopper } from "react-popper";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { Placement } from "@popperjs/core";
import Portal from "./Portal";
import { Tooltip } from "./ui";

type Props = {
  buttonChildren: ReactNode;
  children: ReactNode;
  buttonClassName?: string;
  itemsClassName?: string;
  placement?: Placement;
  offset?: [number | null | undefined, number | null | undefined];
  tooltipContent?: ReactNode;
  tooltipPlacement?: Placement;
};

export default function Dropdown(props: Props) {
  const {
    buttonChildren,
    children,
    buttonClassName = "",
    itemsClassName = "",
    placement,
    offset,
    tooltipContent,
    tooltipPlacement,
  } = props;

  const referenceElementRef = useRef<HTMLButtonElement | null>(null);
  const [popperElement, setPopperElement] = useState<HTMLElement | null>(null);
  const { styles, attributes } = usePopper(
    referenceElementRef.current,
    popperElement,
    {
      placement,
      modifiers: [{ name: "offset", options: { offset } }],
    },
  );

  return (
    <Menu>
      {({ open }) => (
        <>
          <MenuButton
            data-testid="dropdown-button"
            ref={referenceElementRef}
            className={buttonClassName}
            contentEditable={false}
          >
            <Tooltip
              disabled={!tooltipContent}
              content={tooltipContent}
              delay={[200, 0]}
              placement={tooltipPlacement}
            >
              <span>{buttonChildren}</span>
            </Tooltip>
          </MenuButton>
          {open && (
            <Portal>
              <MenuItems
                ref={setPopperElement}
                className={`z-50 w-52 overflow-hidden text-sm bg-base-200 rounded-sm shadow-popover focus:outline-hidden ${itemsClassName}`}
                static
                style={styles.popper}
                {...attributes.popper}
              >
                {children}
              </MenuItems>
            </Portal>
          )}
        </>
      )}
    </Menu>
  );
}

type DropdownItemProps =
  | {
      children: ReactNode;
      onClick: MouseEventHandler<HTMLButtonElement>;
      as?: "button";
      disabled?: boolean;
      target?: string;
      className?: string;
    }
  | {
      children: ReactNode;
      href: string;
      as: "a";
      target?: string;
      className?: string;
    }
  | {
      children: ReactNode;
      href: string;
      as: "link";
      target?: string;
      className?: string;
    };

export function DropdownItem(props: DropdownItemProps) {
  const { children, target = "_blank", className = "" } = props;

  const itemClassName = useCallback(
    (focus: boolean) =>
      `flex w-full items-center px-4 py-2 text-left text-sm text-base-content select-none ${
        focus ? "bg-base-content/10" : ""
      } ${className}`,
    [className],
  );

  return (
    <MenuItem
      disabled={props.as !== "a" && props.as !== "link" && props.disabled}
    >
      {({ focus }) =>
        props.as === "a" || props.as === "link" ? (
          <a
            className={itemClassName(focus)}
            href={props.href}
            target={target}
            rel="noopener noreferrer"
          >
            {children}
          </a>
        ) : (
          <button
            className={`${itemClassName(focus)} disabled:opacity-50`}
            onClick={props.onClick}
            disabled={props.disabled}
          >
            {children}
          </button>
        )
      }
    </MenuItem>
  );
}
