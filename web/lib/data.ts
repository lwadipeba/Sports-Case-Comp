import type {
  HeatmapsArtifact,
  ModelArtifact,
  MomentsArtifact,
  RostersArtifact,
  ValidationReport,
} from "../types/dashboard";

export interface DashboardDataBundle {
  model: ModelArtifact;
  rosters: RostersArtifact;
  heatmaps: HeatmapsArtifact;
  moments: MomentsArtifact;
  validation: ValidationReport;
}

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

async function fetchJsonArtifact<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Failed to load ${path} (HTTP ${response.status})`);
  }
  return (await response.json()) as T;
}

/**
 * Loads all precomputed static pipeline JSON artifacts from `web/public/data/`.
 */
export async function loadDashboardData(
  signal?: AbortSignal
): Promise<DashboardDataBundle> {
  const [model, rosters, heatmaps, moments, validation] = await Promise.all([
    fetchJsonArtifact<ModelArtifact>(`${basePath}/data/model.json`, signal),
    fetchJsonArtifact<RostersArtifact>(`${basePath}/data/rosters.json`, signal),
    fetchJsonArtifact<HeatmapsArtifact>(`${basePath}/data/heatmaps.json`, signal),
    fetchJsonArtifact<MomentsArtifact>(`${basePath}/data/moments.json`, signal),
    fetchJsonArtifact<ValidationReport>(`${basePath}/data/validation.json`, signal),
  ]);

  return { model, rosters, heatmaps, moments, validation };
}
