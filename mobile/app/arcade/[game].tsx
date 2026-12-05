import { useEffect } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArcadeGameView } from "@/components/ArcadeGame";
import { PixelGameRoute } from "@/components/PixelGameRoute";
import { isPlayableGameId } from "@cairn/shared/arcade/registry";

/** Dynamic full-screen route for all playable Cairn Arcade cartridges (`/arcade/<game>`). */
export default function ArcadeGameRoute() {
  const { game } = useLocalSearchParams<{ game?: string }>();
  const router = useRouter();
  const valid = typeof game === "string" && isPlayableGameId(game);

  useEffect(() => {
    if (!valid) router.back();
  }, [valid, router]);

  if (!valid) return null;
  return (
    <PixelGameRoute gameId={game}>
      <ArcadeGameView id={game} />
    </PixelGameRoute>
  );
}
