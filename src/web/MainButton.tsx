import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { Icon } from './icons';

type Props = { text: string; className?: string } & (
  | ({ href: string } & AnchorHTMLAttributes<HTMLAnchorElement>)
  | ({ href?: undefined } & ButtonHTMLAttributes<HTMLButtonElement>)
);

/**
 * The button for the main action in a view. On hover or focus its dot fills the button and an arrow appears.
 * Adapted from Interactive Hover Button by dillionverma on 21st.dev.
 */
export function MainButton({ text, className = '', ...rest }: Props) {
  const name = `button main ${className}`.trim();
  // The second copy of the label is only for show, so screen readers skip it.
  const inside = <><span>{text}</span><span className="main-on" aria-hidden="true">{text}<Icon name="arrow" /></span></>;
  return rest.href === undefined ? <button {...rest} className={name}>{inside}</button> : <a {...rest} className={name}>{inside}</a>;
}
