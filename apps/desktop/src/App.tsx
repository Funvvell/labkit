import { Navigate, type RouteObject } from "react-router";
import { NotFoundRedirect } from "./host/router";
import { ProjectsPage } from "./modules/projects/ProjectsPage";
import { ProjectDetailPage } from "./modules/projects/ProjectDetailPage";
import { RecordsPage } from "./modules/records/RecordsPage";
import { FilesPage } from "./modules/files/FilesPage";
import { SettingsPage } from "./modules/settings/SettingsPage";
import { SpecimenPage } from "./modules/settings/SpecimenPage";

export const appRoutes: RouteObject[] = [
  { index: true, element: <Navigate to="/projects" replace /> },
  { path: "projects", element: <ProjectsPage /> },
  { path: "project/:id", element: <ProjectDetailPage /> },
  { path: "records/:type?", element: <RecordsPage /> },
  { path: "files", element: <FilesPage /> },
  { path: "settings/:section?", element: <SettingsPage /> },
  { path: "specimen", element: <SpecimenPage /> },
  { path: "*", element: <NotFoundRedirect /> },
];
