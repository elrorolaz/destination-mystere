// M6 — configuration d'une partie à la demande : périmètre (Europe / France
// & train), difficulté (3 niveaux selon la taille des villes autorisées) et
// nombre de tours (3 à 5). La soumission transmet la configuration en query
// string vers /jouer (?scope=…&difficulty=…&rounds=…).
import type { Metadata } from "next";
import OnDemandConfig from "@/components/home/OnDemandConfig";

export const metadata: Metadata = {
  title: "Partie à la demande",
  description:
    "Configurez votre partie : périmètre (Europe ou France & train), difficulté et nombre de tours.",
};

export default function ALaDemandePage() {
  return <OnDemandConfig />;
}
