/** Fallback clubs for the favourite-team picker when API-Football is out of requests.
 *  Ids are API-Football team ids; logos come from its public CDN, which needs no key. */
const C = (id: number, name: string) => ({ id, name, logo: `https://media.api-sports.io/football/teams/${id}.png` });

export const FALLBACK_CLUBS: Record<number, { id: number; name: string; logo: string }[]> = {
  39: [C(42, "Arsenal"), C(66, "Aston Villa"), C(35, "Bournemouth"), C(55, "Brentford"), C(51, "Brighton"), C(44, "Burnley"),
    C(49, "Chelsea"), C(52, "Crystal Palace"), C(45, "Everton"), C(36, "Fulham"), C(63, "Leeds"), C(40, "Liverpool"),
    C(50, "Manchester City"), C(33, "Manchester United"), C(34, "Newcastle"), C(65, "Nottingham Forest"), C(746, "Sunderland"),
    C(47, "Tottenham"), C(48, "West Ham"), C(39, "Wolves")],
  140: [C(531, "Athletic Club"), C(530, "Atletico Madrid"), C(529, "Barcelona"), C(538, "Celta Vigo"), C(546, "Getafe"),
    C(727, "Osasuna"), C(728, "Rayo Vallecano"), C(543, "Real Betis"), C(541, "Real Madrid"), C(548, "Real Sociedad"),
    C(536, "Sevilla"), C(532, "Valencia"), C(533, "Villarreal")],
  135: [C(499, "Atalanta"), C(500, "Bologna"), C(502, "Fiorentina"), C(505, "Inter"), C(496, "Juventus"), C(487, "Lazio"),
    C(489, "AC Milan"), C(492, "Napoli"), C(497, "AS Roma"), C(503, "Torino")],
  78: [C(165, "Borussia Dortmund"), C(163, "Borussia Mönchengladbach"), C(169, "Eintracht Frankfurt"), C(157, "Bayern München"),
    C(168, "Bayer Leverkusen"), C(173, "RB Leipzig"), C(172, "VfB Stuttgart"), C(161, "VfL Wolfsburg"), C(182, "Union Berlin")],
  61: [C(79, "Lille"), C(80, "Lyon"), C(81, "Marseille"), C(91, "Monaco"), C(84, "Nice"), C(85, "Paris Saint Germain"),
    C(94, "Rennes"), C(116, "Lens")],
};
