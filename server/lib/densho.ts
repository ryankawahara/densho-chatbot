import axios from "axios";

const DENSHO_API_URL = "https://ddr.densho.org/api/0.2/search/";

export interface DenshoItem {
  id: string;
  title: string;
  description: string;
  links: { html: string; json: string; img: string; thumb: string };
  creators: string[];
  model: string;
}

export async function searchDensho(query: string): Promise<DenshoItem[]> {
  try {
    const response = await axios.get(DENSHO_API_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"
      },
      params: {
        fulltext: query,
        limit: 5,
        models: "segment" 
      }
    });
    // The API returns { count, objects: [...] }
    return response.data.objects || [];
  } catch (error) {
    console.error("Densho API error:", error);
    return [];
  }
}
