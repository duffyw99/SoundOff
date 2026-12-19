import { useEffect, useRef } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useSession } from '../session';

export function Layout() {
  const { state, signOut } = useSession();
  const location = useLocation();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);

  // Move focus to the page content when the screen changes, so keyboard and screen-reader users
  // start at the top of the new screen instead of in the middle of the old one.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus();
  }, [location.pathname]);

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="band" id="band">
        <div className="band-inner">
          <div className="band-top">
            <Link className="wordmark" to="/">
              SoundOff!
            </Link>
            {state.status === 'ready' && (
              <div className="who">
                <span>{state.me.user.displayName}</span>
                <button type="button" className="linklike" onClick={() => void signOut()}>
                  Sign out
                </button>
              </div>
            )}
          </div>
          <div id="band-tabs" />
        </div>
      </header>
      <main id="main" tabIndex={-1} ref={main}>
        <Outlet />
      </main>
    </>
  );
}
