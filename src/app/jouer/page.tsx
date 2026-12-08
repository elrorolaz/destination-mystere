// M3 — écran de jeu. M6 : la page lit les query params pour savoir quel match
// lancer — sans paramètre : le défi quotidien (défaut) ; avec ?scope=…&
// difficulty=…&rounds=… (venus de /a-la-demande) : un match à la demande ;
// avec ?tutoriel=1 : la partie tutoriel (fixture, 1 tour).
import type { Metadata } from "next";
import GameScreen from "@/components/game/GameScreen";
import { hasOnDemandParams, isTutorialParam, parseOnDemandParams } from "@/lib/on-demand";

export const metadata: Metadata = {
  title: "Jouer",
  description:
    "Devinez la destination du jour en six essais, avec la carte de l'Europe.",
};

export default async function JouerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const tutorial = isTutorialParam(sp);
  const onDemand = !tutorial && hasOnDemandParams(sp) ? parseOnDemandParams(sp) : null;
  return <GameScreen onDemandConfig={onDemand} tutorial={tutorial} />;
}
