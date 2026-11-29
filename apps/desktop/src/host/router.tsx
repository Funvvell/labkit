import { useEffect } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useUIStore } from "./store";

export function NotFoundRedirect() {
  const location = useLocation(), navigate = useNavigate();
  useEffect(() => {
    useUIStore.getState().toast("页面不存在，已返回上级");
    const parent = location.pathname.startsWith("/project/") ? "/projects" : location.pathname.startsWith("/records/") ? "/records/tasks" : location.pathname.startsWith("/settings/") ? "/settings/general" : "/projects";
    navigate(parent, { replace: true });
  }, [location.pathname, navigate]);
  return <Navigate to="/projects" replace />;
}
