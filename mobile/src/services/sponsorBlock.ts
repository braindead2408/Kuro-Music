import axios from "axios";

export interface SkipSegment {
  start: number;
  end: number;
  category: string;
}

const segmentCache = new Map<string, SkipSegment[]>();

/**
 * Fetches SponsorBlock `music_offtopic` segments (non-music intros/outros/skits)
 * from the public SponsorBlock API. Returns [] cleanly if none exist.
 */
export async function fetchMusicSkipSegments(videoId: string): Promise<SkipSegment[]> {
  if (!videoId) return [];
  const cached = segmentCache.get(videoId);
  if (cached !== undefined) return cached;

  try {
    const res = await axios.get<
      { segment?: [number, number]; category?: string }[]
    >("https://sponsor.ajay.app/api/skipSegments", {
      params: {
        videoID: videoId,
        category: "music_offtopic",
      },
      timeout: 4500,
    });

    const parsed: SkipSegment[] = (Array.isArray(res.data) ? res.data : [])
      .filter(
        (item) =>
          Array.isArray(item.segment) &&
          item.segment.length === 2 &&
          typeof item.segment[0] === "number" &&
          typeof item.segment[1] === "number" &&
          item.segment[1] > item.segment[0] + 1
      )
      .map((item) => ({
        start: item.segment![0],
        end: item.segment![1],
        category: item.category ?? "music_offtopic",
      }));

    segmentCache.set(videoId, parsed);
    return parsed;
  } catch {
    segmentCache.set(videoId, []);
    return [];
  }
}
