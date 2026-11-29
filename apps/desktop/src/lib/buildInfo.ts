const version = import.meta.env.VITE_LABKIT_VERSION || "2.0.0";
const buildId = import.meta.env.VITE_LABKIT_BUILD_ID || "";

export const buildInfo = {
  version,
  buildId,
  displayVersion: buildId ? `${version} · ${buildId}` : version,
  isTestBuild: Boolean(buildId)
};
