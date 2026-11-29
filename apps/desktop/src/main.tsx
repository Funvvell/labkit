import { useEffect, useState } from "react";
import { createHashRouter, RouterProvider, useLocation } from "react-router";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { appRoutes } from "./App";
import { ModuleProvider } from "./host/ModuleRegistry";
import { useKeybindings } from "./host/keybindings";
import { RouterNavigationBridge } from "./host/navigation";
import { useWindowCloseGuard } from "./host/useWindowCloseGuard";
import { AppLayout } from "./host/shell/AppLayout";
import { ErrorBoundary } from "./host/shell/ErrorBoundary";
import { ToastHost } from "./components/overlays";
import { WelcomePage } from "./modules/projects/WelcomePage";
import { vaultService, vaultKeys } from "./host/services/vault";
import { useUIStore } from "./host/store";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/components.css";
import "./styles/pages.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 2000, refetchOnWindowFocus: true }, mutations: { retry: false } } });
const router = createHashRouter([{ id: "root", element: <RootRoute />, children: appRoutes }]);
function RootRoute() {
  useKeybindings();
  useWindowCloseGuard();
  const location = useLocation();
  const vault = useQuery({ queryKey: vaultKeys.info, queryFn: () => vaultService.info() });
  const theme = useUIStore((state) => state.theme);
  const density = useUIStore((state) => state.density);
  const sidebar = useUIStore((state) => state.sidebar);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme === "system" ? (systemDark ? "dark" : "light") : theme;
    document.documentElement.dataset.density = density;
    document.documentElement.dataset.sidebar = sidebar;
  }, [theme, density, sidebar, systemDark, location.pathname]);
  if (vault.isLoading) return <div className="welcome"><div className="welcome-card"><h1>LabKit</h1><p>正在读取本地配置…</p></div></div>;
  return <><RouterNavigationBridge /><ToastHost />{vault.data ? <ModuleProvider><AppLayout /></ModuleProvider> : <WelcomePage />}</>;
}
export function App() {
  return <ErrorBoundary><QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider></ErrorBoundary>;
}
