/**
 * The connection-score benchmark's pairs (liked artist → compared artist): the ones the scoring PRs were checked
 * against (#26–#40: a garage-rock circle around Ty Segall and Osees, big hubs like Taylor Swift and will.i.am), and
 * pairs that showed a problem since (King Gizzard → Tool's 0.22 collaborator hop). Names resolve to the most
 * connected artist of that name. Add a pair whenever a score looks wrong, so later changes show what they do to it.
 */
export const PAIRS: [string, string][] = [
  ["Osees", "Iguana Death Cult"],
  ["Tim Hellman", "Iguana Death Cult"],
  ["Ty Segall", "Iguana Death Cult"],
  ["Fuzz", "Iguana Death Cult"],
  ["Mikal Cronin", "Ty Segall"],
  ["White Fence", "Ty Segall"],
  ["Osees", "King Gizzard & the Lizard Wizard"],
  ["King Gizzard & the Lizard Wizard", "Tool"],
  ["Tool", "System of a Down"],
  ["Osees", "Taylor Swift"],
  ["Ty Segall", "Taylor Swift"],
  ["Taylor Swift", "Ty Segall"],
  ["Swapmeet", "will.i.am"],
  ["Swapmeet", "Scarlett Johansson"],
];

/** A taste profile scored against a few artists, as on Connection and Upcoming (#40). */
export const LIKED = ["Ty Segall", "Osees", "Fuzz", "Iguana Death Cult", "Swapmeet"];
export const COMPARED = ["Taylor Swift", "will.i.am", "King Gizzard & the Lizard Wizard", "Wyatt Flores"];
