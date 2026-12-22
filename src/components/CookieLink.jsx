import { tx } from "../lib/i18n";

// "Cookie settings": opens the cookie banner again (public/cookies.js) so people can change their Google Analytics choice
export default function CookieLink({ className = "", style }) {
  return (
    <a href="#cookies" className={className} style={style} onClick={(e) => { e.preventDefault(); window.jvCookies?.open(); }}>
      {tx("Cookie settings")}
    </a>
  );
}
