/** The desktop themes' own faces, from Google Fonts under the OFL (each package carries its
 *  licence). Loaded for the theme in use; until then, and if one fails, text is the system's. */
import { Geist_400Regular } from "@expo-google-fonts/geist/400Regular";
import { Geist_500Medium } from "@expo-google-fonts/geist/500Medium";
import { Geist_600SemiBold } from "@expo-google-fonts/geist/600SemiBold";
import { Geist_700Bold } from "@expo-google-fonts/geist/700Bold";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono/400Regular";
import { GeistMono_700Bold } from "@expo-google-fonts/geist-mono/700Bold";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { JetBrainsMono_700Bold } from "@expo-google-fonts/jetbrains-mono/700Bold";
import { Nunito_400Regular } from "@expo-google-fonts/nunito/400Regular";
import { Nunito_500Medium } from "@expo-google-fonts/nunito/500Medium";
import { Nunito_600SemiBold } from "@expo-google-fonts/nunito/600SemiBold";
import { Nunito_700Bold } from "@expo-google-fonts/nunito/700Bold";
import { ShareTechMono_400Regular } from "@expo-google-fonts/share-tech-mono/400Regular";
import { SourceCodePro_400Regular } from "@expo-google-fonts/source-code-pro/400Regular";
import { SourceCodePro_700Bold } from "@expo-google-fonts/source-code-pro/700Bold";
import { SourceSans3_400Regular } from "@expo-google-fonts/source-sans-3/400Regular";
import { SourceSans3_500Medium } from "@expo-google-fonts/source-sans-3/500Medium";
import { SourceSans3_600SemiBold } from "@expo-google-fonts/source-sans-3/600SemiBold";
import { SourceSans3_700Bold } from "@expo-google-fonts/source-sans-3/700Bold";
import { loadAsync } from "expo-font";
import { useEffect, useState } from "react";
import type { Theme } from "../../../shared/themes";
import type { Faces, Fonts } from "../sidebar";

type Files = [regular: number, medium: number, semibold: number, bold: number];
/** By the name a theme gives. Mono text is small and rare, so two weights do; Share Tech Mono has one. */
const FILES: Record<string, Files> = {
  Geist: [Geist_400Regular, Geist_500Medium, Geist_600SemiBold, Geist_700Bold],
  "Geist Mono": [GeistMono_400Regular, GeistMono_400Regular, GeistMono_700Bold, GeistMono_700Bold],
  "JetBrains Mono": [JetBrainsMono_400Regular, JetBrainsMono_400Regular, JetBrainsMono_700Bold, JetBrainsMono_700Bold],
  Nunito: [Nunito_400Regular, Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold],
  "Share Tech Mono": [ShareTechMono_400Regular, ShareTechMono_400Regular, ShareTechMono_400Regular, ShareTechMono_400Regular],
  "Source Code Pro": [SourceCodePro_400Regular, SourceCodePro_400Regular, SourceCodePro_700Bold, SourceCodePro_700Bold],
  "Source Sans 3": [SourceSans3_400Regular, SourceSans3_500Medium, SourceSans3_600SemiBold, SourceSans3_700Bold],
};
const WEIGHTS = ["400", "500", "600", "700"] as const;
const facesOf = (family: string) => Object.fromEntries(WEIGHTS.map((w) => [w, `${family}-${w}`])) as Faces;

export function useFonts(theme: Theme): Fonts {
  const [families, setFamilies] = useState<Record<string, Faces>>({});
  useEffect(() => {
    for (const family of [theme.font, theme.mono]) {
      const files = FILES[family], faces = facesOf(family);
      if (!files) continue;               // "" is the system's own
      loadAsync(Object.fromEntries(WEIGHTS.map((w, i) => [faces[w], files[i]!])))
        .then(() => setFamilies((had) => (had[family] ? had : { ...had, [family]: faces })), () => {});
    }
  }, [theme.font, theme.mono]);
  return { families };
}
