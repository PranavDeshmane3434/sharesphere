import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Layout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const wide = pathname.startsWith("/resources/");
  const libraryActive = ["/saved", "/downloads", "/uploads"].some((path) =>
    pathname.startsWith(path)
  );

  const closeMenu = (event) => {
    const menu = event.currentTarget.closest("details");
    if (menu) menu.open = false;
  };

  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="site-logo">
            ShareSphere
          </Link>

          {user ? (
            <nav className="site-nav" aria-label="Main navigation">
              <div className="nav-links">
                <NavLink to="/browse">Browse</NavLink>

                <details className="nav-dropdown">
                  <summary className={libraryActive ? "active" : ""}>
                    My Library
                    <span className="nav-chevron" aria-hidden="true">⌄</span>
                  </summary>
                  <div className="nav-dropdown-menu">
                    <NavLink to="/saved" onClick={closeMenu}>Saved</NavLink>
                    <NavLink to="/downloads" onClick={closeMenu}>Downloads</NavLink>
                    <NavLink to="/uploads" onClick={closeMenu}>My uploads</NavLink>
                  </div>
                </details>

                <NavLink to="/transactions">Transactions</NavLink>
                {user.role === "ADMIN" && (
                  <NavLink to="/admin">Admin</NavLink>
                )}
              </div>

              <div className="nav-actions">
                <NavLink to="/upload" className="nav-upload">
                  + Upload
                </NavLink>

                {user.role !== "ADMIN" && (
                  <span className="credit-badge" aria-label={`${user.credits} credits available`}>
                    {user.credits} credits
                  </span>
                )}

                <details className="nav-dropdown account-dropdown">
                  <summary>
                    Account
                    <span className="nav-chevron" aria-hidden="true">⌄</span>
                  </summary>
                  <div className="nav-dropdown-menu nav-dropdown-menu-right">
                    <button className="logout-btn" onClick={logout}>
                      Log out
                    </button>
                  </div>
                </details>
              </div>
            </nav>
          ) : (
            <nav className="site-nav" aria-label="Account navigation">
              <div className="nav-links">
                <NavLink to="/login">Log in</NavLink>
                <NavLink to="/register" className="nav-register">Register</NavLink>
              </div>
            </nav>
          )}
        </div>
      </header>

      <main className={`page${wide ? " page-wide" : ""}`}>
        <Outlet />
      </main>
    </>
  );
}