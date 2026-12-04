export interface TeamColorPalette {
  primary: string;
  secondary: string;
  text: string;
  name: string;
}

/**
 * Dark-arena-tuned color palettes for all 30 NBA teams (`rosters.json` keys).
 * 100% offline — zero external image or logo dependencies.
 */
export const TEAM_COLORS: Record<string, TeamColorPalette> = {
  ATL: { primary: "#C8102E", secondary: "#FDB927", text: "#FFFFFF", name: "Atlanta Hawks" },
  BKN: { primary: "#222733", secondary: "#E2E8F0", text: "#FFFFFF", name: "Brooklyn Nets" },
  BOS: { primary: "#007A33", secondary: "#BA9653", text: "#FFFFFF", name: "Boston Celtics" },
  CHA: { primary: "#00788C", secondary: "#5CE1E6", text: "#FFFFFF", name: "Charlotte Hornets" },
  CHI: { primary: "#CE1141", secondary: "#1E293B", text: "#FFFFFF", name: "Chicago Bulls" },
  CLE: { primary: "#860038", secondary: "#FDBB30", text: "#FFFFFF", name: "Cleveland Cavaliers" },
  DAL: { primary: "#00538C", secondary: "#B8C4CA", text: "#FFFFFF", name: "Dallas Mavericks" },
  DEN: { primary: "#0E2240", secondary: "#FEC524", text: "#FFFFFF", name: "Denver Nuggets" },
  DET: { primary: "#C8102E", secondary: "#1D42BA", text: "#FFFFFF", name: "Detroit Pistons" },
  GSW: { primary: "#1D428A", secondary: "#FFC72C", text: "#FFFFFF", name: "Golden State Warriors" },
  HOU: { primary: "#CE1141", secondary: "#C4CED4", text: "#FFFFFF", name: "Houston Rockets" },
  IND: { primary: "#002D62", secondary: "#FDBB30", text: "#FFFFFF", name: "Indiana Pacers" },
  LAC: { primary: "#1D428A", secondary: "#C8102E", text: "#FFFFFF", name: "LA Clippers" },
  LAL: { primary: "#552583", secondary: "#FDB927", text: "#FFFFFF", name: "Los Angeles Lakers" },
  MEM: { primary: "#5D76A9", secondary: "#F5B112", text: "#FFFFFF", name: "Memphis Grizzlies" },
  MIA: { primary: "#98002E", secondary: "#F9A01B", text: "#FFFFFF", name: "Miami Heat" },
  MIL: { primary: "#00471B", secondary: "#EEE1C6", text: "#FFFFFF", name: "Milwaukee Bucks" },
  MIN: { primary: "#0C2340", secondary: "#78BE20", text: "#FFFFFF", name: "Minnesota Timberwolves" },
  NOP: { primary: "#0C2340", secondary: "#C8102E", text: "#FFFFFF", name: "New Orleans Pelicans" },
  NYK: { primary: "#006BB6", secondary: "#F58426", text: "#FFFFFF", name: "New York Knicks" },
  OKC: { primary: "#007AC1", secondary: "#EF3B24", text: "#FFFFFF", name: "Oklahoma City Thunder" },
  ORL: { primary: "#0077C0", secondary: "#C4CED4", text: "#FFFFFF", name: "Orlando Magic" },
  PHI: { primary: "#006BB6", secondary: "#ED174C", text: "#FFFFFF", name: "Philadelphia 76ers" },
  PHX: { primary: "#1D1160", secondary: "#E56020", text: "#FFFFFF", name: "Phoenix Suns" },
  POR: { primary: "#E03A3E", secondary: "#1E293B", text: "#FFFFFF", name: "Portland Trail Blazers" },
  SAC: { primary: "#5A2D81", secondary: "#94A3B8", text: "#FFFFFF", name: "Sacramento Kings" },
  SAS: { primary: "#252B36", secondary: "#CBD5E1", text: "#FFFFFF", name: "San Antonio Spurs" },
  TOR: { primary: "#CE1141", secondary: "#94A3B8", text: "#FFFFFF", name: "Toronto Raptors" },
  UTA: { primary: "#1E3A5F", secondary: "#F9A01B", text: "#FFFFFF", name: "Utah Jazz" },
  WAS: { primary: "#002B5C", secondary: "#E31837", text: "#FFFFFF", name: "Washington Wizards" },
};

const FALLBACK_COLORS: TeamColorPalette = {
  primary: "#1E293B",
  secondary: "#38BDF8",
  text: "#F8FAFC",
  name: "NBA Team",
};

export function getTeamColors(team?: string): TeamColorPalette {
  if (!team) return FALLBACK_COLORS;
  return TEAM_COLORS[team.toUpperCase()] ?? FALLBACK_COLORS;
}
