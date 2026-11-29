import { useEffect } from "react";
import { useNavigate, type NavigateFunction } from "react-router";

let routerNavigate: NavigateFunction | null = null;

/** Route context-menu actions through React Router so blockers can intercept them. */
export function navigate(path: string) {
  if (routerNavigate) routerNavigate(path);
  else window.location.hash = `#${path}`;
}

export function RouterNavigationBridge() {
  const navigate = useNavigate();
  useEffect(() => {
    routerNavigate = navigate;
    return () => {
      if (routerNavigate === navigate) routerNavigate = null;
    };
  }, [navigate]);
  return null;
}
