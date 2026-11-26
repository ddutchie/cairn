import { PixelGameRoute } from "@/components/PixelGameRoute";
import { LittleFireView } from "@/components/LittleFireGame";

/** The hidden A Little Fire game as a full-screen route (see PixelGameRoute). */
export default function LittleFireRoute() {
  return (
    <PixelGameRoute>
      <LittleFireView />
    </PixelGameRoute>
  );
}
