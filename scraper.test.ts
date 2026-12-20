import { describe, it, expect, vi, afterEach } from "vitest";
import { PokemonChampionsScraper } from "./scraper.ts";
import type { NewsListItem, RankBattleNews } from "./types.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

// モック KVNamespace 実装
function createMockKV(): KVNamespace {
  const store = new Map<string, string>();

  return {
    get: vi.fn().mockImplementation(async (key: string) => {
      return store.get(key) ?? null;
    }),
    put: vi.fn().mockImplementation(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn().mockImplementation(async (key: string) => {
      store.delete(key);
    }),
    list: vi.fn().mockImplementation(async (options?: { prefix?: string }) => {
      const prefix = options?.prefix ?? "";
      const keys = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true, cursor: "" };
    }),
  } as unknown as KVNamespace;
}

describe("PokemonChampionsScraper", () => {
  it("filterRankBattleNews - ランクバトルの告知のみを正しくフィルタリングできる", () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    const items: NewsListItem[] = [
      {
        id: "1",
        reg: 1,
        title: "「ランクバトル シーズンM-1」開催中！",
        kindTxt: "ランクバトル",
        infoKind: 11,
        banner: "",
        isImportant: 0,
        stAt: 1,
        link: "news/1",
      },
      {
        id: "2",
        reg: 1,
        title: "「ランクバトル シーズン1」開催中！",
        kindTxt: "ランクバトル",
        kind: "11",
        banner: "",
        isImportant: 0,
        stAt: 2,
        link: "news/2",
      },
      {
        id: "3",
        reg: 1,
        title: "メンテナンスのお知らせ",
        kindTxt: "お知らせ",
        infoKind: 1,
        banner: "",
        isImportant: 0,
        stAt: 3,
        link: "news/3",
      },
    ];

    const filtered = scraper.filterRankBattleNews(items);
    expect(filtered.length).toBe(2);
    expect(filtered[0].title).toBe("「ランクバトル シーズンM-1」開催中！");
    expect(filtered[1].title).toBe("「ランクバトル シーズン1」開催中！");
  });

  it("saveNews & isAlreadyFetched - ニュースの保存と存在チェックが動作する", async () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    const news: RankBattleNews = {
      url: "https://example.com/news/1",
      title: "「ランクバトル シーズンM-1」開催中！",
      season: "M-1",
      regulation: "M-A",
      fetchedAt: new Date().toISOString(),
    };

    expect(await scraper.isAlreadyFetched(news.url)).toBe(false);
    await scraper.saveNews(news);
    expect(await scraper.isAlreadyFetched(news.url)).toBe(true);
  });

  it("extractPageContent - HTMLからシーズン、レギュレーション、日付、リンクを抽出できる", async () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    const mockHtml = `
      <html>
        <body>
          <div class="article-body">
            <p>ランクバトル シーズンM-1 が開催されます！</p>
            <p>使用可能なルールは レギュレーションM-A です。</p>
            <p>開催期間: 2026年4月8日（水）～5月13日（水）10:59</p>
            <a href="https://example.com/pokemon-list">参加できるポケモン</a>
          </div>
        </body>
      </html>
    `;

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(mockHtml, { status: 200 }));

    const result = await scraper.extractPageContent({
      id: "1",
      reg: 1,
      title: "「ランクバトル シーズンM-1」開催中！",
      kindTxt: "ランクバトル",
      banner: "",
      isImportant: 0,
      stAt: 1,
      link: "news/1",
    });

    expect(result).not.toBeNull();
    expect(result?.season).toBe("M-1");
    expect(result?.regulation).toBe("M-A");
    expect(result?.startAt).toBe("2026-04-08");
    expect(result?.endAt).toBe("2026-05-13T10:59:00");
    expect(result?.pokemonLink).toBe("https://example.com/pokemon-list");
  });

  it("fetchPokemonList - ポケモンリストHTMLから配列を抽出できる", async () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    const mockHtml = `
      <script>
        const pokemons = [
          ["0003-000", "フシギバナ", "フシギバナ"],
          ["0006-000", "リザードン", "リザードン"]
        ];
      </script>
    `;

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(mockHtml, { status: 200 }));

    const list = await scraper.fetchPokemonList("https://example.com/pokemon-list");
    expect(list.length).toBe(2);
    expect(list[0]).toEqual({ id: "0003-000", name: "フシギバナ" });
    expect(list[1]).toEqual({ id: "0006-000", name: "リザードン" });
  });

  it("generateAllDataJson - 全データJSONを構築してKVキャッシュに保存できる", async () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    const news: RankBattleNews = {
      url: "https://example.com/news/1",
      title: "「ランクバトル シーズンM-1」開催中！",
      season: "M-1",
      regulation: "M-A",
      pokemonLink: "https://example.com/pokemon-list",
      startAt: "2026-04-08",
      endAt: "2026-05-13T10:59:00",
      fetchedAt: new Date().toISOString(),
    };
    await scraper.saveNews(news);

    await mockKV.put(
      "regulation_pokemon:M-A",
      JSON.stringify([{ id: "0003-000", name: "フシギバナ" }])
    );

    const allData = await scraper.generateAllDataJson();
    expect(allData.seasons.length).toBe(1);
    expect(allData.seasons[0].season).toBe("M-1");
    expect(allData.seasons[0].regulation).toBe("M-A");
    expect(allData.regulations["M-A"]).toBeDefined();
    expect(allData.regulations["M-A"].pokemons.length).toBe(1);
    expect(allData.regulations["M-A"].pokemons[0].name).toBe("フシギバナ");
  });

  it("saveNews - all_news キャッシュ生成後に新シーズンを保存すると getAllSavedNews と all_data に反映される", async () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    await scraper.saveNews({
      url: "https://example.com/news/1",
      title: "「ランクバトル シーズンM-1」開催中！",
      season: "M-1",
      regulation: "M-A",
      pokemonLink: "https://example.com/p-a",
      startAt: "2026-04-08",
      endAt: "2026-05-13T10:59:00",
      fetchedAt: "2026-04-08T00:00:00.000Z",
    });
    await mockKV.put(
      "regulation_pokemon:M-A",
      JSON.stringify([{ id: "0003-000", name: "フシギバナ" }])
    );

    await scraper.generateAllDataJson();

    await scraper.saveNews({
      url: "https://example.com/news/2",
      title: "「ランクバトル シーズンM-2」開催中！",
      season: "M-2",
      regulation: "M-B",
      pokemonLink: "https://example.com/p-b",
      startAt: "2026-05-13",
      endAt: "2026-06-17T10:59:00",
      fetchedAt: "2026-05-13T00:00:00.000Z",
    });
    await mockKV.put(
      "regulation_pokemon:M-B",
      JSON.stringify([{ id: "0006-000", name: "リザードン" }])
    );

    const allData = await scraper.generateAllDataJson();
    expect(allData.seasons.map((s) => s.season)).toEqual(["M-1", "M-2"]);
    expect(allData.regulations["M-B"].url).toBe("https://example.com/p-b");
    expect((await scraper.getAllSavedNews()).map((n) => n.season)).toEqual(["M-1", "M-2"]);
  });

  it("scrapeAll - 古い all_news キャッシュが残っていても news:* が揃っていれば自己修復する", async () => {
    const mockKV = createMockKV();
    const scraper = new PokemonChampionsScraper(mockKV);

    const m1: RankBattleNews = {
      url: "https://champions-news.pokemon-home.com/ja/page/1.html",
      title: "「ランクバトル シーズンM-1」開催中！",
      season: "M-1",
      regulation: "M-A",
      pokemonLink: "https://example.com/p-a",
      startAt: "2026-04-08",
      endAt: "2026-05-13T10:59:00",
      fetchedAt: "2026-04-08T00:00:00.000Z",
    };
    const m2: RankBattleNews = {
      url: "https://champions-news.pokemon-home.com/ja/page/2.html",
      title: "「ランクバトル シーズンM-2」開催中！",
      season: "M-2",
      regulation: "M-B",
      pokemonLink: "https://example.com/p-b",
      startAt: "2026-05-13",
      endAt: "2026-06-17T10:59:00",
      fetchedAt: "2026-05-13T00:00:00.000Z",
    };

    await mockKV.put(`news:${m1.url}`, JSON.stringify(m1));
    await mockKV.put(`news:${m2.url}`, JSON.stringify(m2));
    await mockKV.put(
      "regulation_pokemon:M-A",
      JSON.stringify([{ id: "0003-000", name: "フシギバナ" }])
    );
    await mockKV.put(
      "regulation_pokemon:M-B",
      JSON.stringify([{ id: "0006-000", name: "リザードン" }])
    );
    await mockKV.put("all_news", JSON.stringify([m1]));

    const listResponse = {
      hash: "h",
      data: [
        {
          id: "1",
          reg: 1,
          title: m1.title,
          kindTxt: "ランクバトル",
          infoKind: 11,
          banner: "",
          isImportant: 0,
          stAt: 1,
          link: "page/1.html",
        },
        {
          id: "2",
          reg: 1,
          title: m2.title,
          kindTxt: "ランクバトル",
          infoKind: 11,
          banner: "",
          isImportant: 0,
          stAt: 2,
          link: "page/2.html",
        },
      ],
    };

    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(listResponse), { status: 200 }));

    await scraper.scrapeAll();

    const allNews = JSON.parse((await mockKV.get("all_news"))!);
    expect(allNews.map((n: RankBattleNews) => n.season)).toEqual(["M-1", "M-2"]);

    const map = JSON.parse((await mockKV.get("season_regulation_map"))!);
    expect(map).toEqual({ "M-1": "M-A", "M-2": "M-B" });

    const allData = JSON.parse((await mockKV.get("all_data"))!);
    expect(allData.seasons.map((s: { season: string }) => s.season)).toEqual(["M-1", "M-2"]);
    expect(allData.regulations["M-B"].url).toBe("https://example.com/p-b");
  });

  it("scrapeAll - kv.list が直前の put を返さない結果整合性遅延でも新規記事とレギュレーションを欠落させない", async () => {
    const laggingKV: KVNamespace = {
      ...createMockKV(),
      list: vi.fn().mockResolvedValue({ keys: [], list_complete: true, cursor: "" }),
    };

    const scraper = new PokemonChampionsScraper(laggingKV);

    const listResponse = {
      hash: "h",
      data: [
        {
          id: "1",
          reg: 1,
          title: "「ランクバトル シーズンM-1」開催中！",
          kindTxt: "ランクバトル",
          infoKind: 11,
          banner: "",
          isImportant: 0,
          stAt: 1,
          link: "page/1.html",
        },
      ],
    };

    const articleHtml = `
      <html>
        <body>
          <div class="article-body">
            <p>ランクバトル シーズンM-1 が開催されます！</p>
            <p>レギュレーションM-A</p>
            <p>2026年4月8日（水）～5月13日（水）10:59</p>
            <a href="https://example.com/p-a">参加できるポケモン</a>
          </div>
        </body>
      </html>
    `;

    const pokemonHtml = `
      <script>
        const pokemons = [
          ["0003-000", "フシギバナ", "フシギバナ"]
        ];
      </script>
    `;

    globalThis.fetch = vi.fn().mockImplementation(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/json/list.json")) {
        return new Response(JSON.stringify(listResponse), { status: 200 });
      }
      if (url.endsWith("/page/1.html")) {
        return new Response(articleHtml, { status: 200 });
      }
      if (url === "https://example.com/p-a") {
        return new Response(pokemonHtml, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    await scraper.scrapeAll();

    const allNews = JSON.parse((await laggingKV.get("all_news"))!);
    expect(allNews.map((n: RankBattleNews) => n.season)).toEqual(["M-1"]);

    const map = JSON.parse((await laggingKV.get("season_regulation_map"))!);
    expect(map).toEqual({ "M-1": "M-A" });

    const allData = JSON.parse((await laggingKV.get("all_data"))!);
    expect(allData.seasons.map((s: { season: string }) => s.season)).toEqual(["M-1"]);
    expect(allData.regulations["M-A"]).toEqual({
      url: "https://example.com/p-a",
      pokemons: [{ id: "0003-000", name: "フシギバナ" }],
    });
  });

  it("deployToNetlify - kv.list 遅延下でも直前の scrapeAll 結果を使って Netlify へ /map.json をアップロードする", async () => {
    const laggingKV: KVNamespace = {
      ...createMockKV(),
      list: vi.fn().mockResolvedValue({ keys: [], list_complete: true, cursor: "" }),
    };

    const scraper = new PokemonChampionsScraper(laggingKV, {
      NETLIFY_SITE_ID: "site-123",
      NETLIFY_ACCESS_TOKEN: "token-abc",
    });

    const listResponse = {
      hash: "h",
      data: [
        {
          id: "1",
          reg: 1,
          title: "「ランクバトル シーズンM-1」開催中！",
          kindTxt: "ランクバトル",
          infoKind: 11,
          banner: "",
          isImportant: 0,
          stAt: 1,
          link: "page/1.html",
        },
      ],
    };

    const articleHtml = `
      <html>
        <body>
          <div class="article-body">
            <p>ランクバトル シーズンM-1 が開催されます！</p>
            <p>レギュレーションM-A</p>
            <p>2026年4月8日（水）～5月13日（水）10:59</p>
            <a href="https://example.com/p-a">参加できるポケモン</a>
          </div>
        </body>
      </html>
    `;

    const pokemonHtml = `
      <script>
        const pokemons = [
          ["0003-000", "フシギバナ", "フシギバナ"]
        ];
      </script>
    `;

    let uploadedBody: string | null = null;
    let createDeploySha1: string | null = null;

    globalThis.fetch = vi.fn().mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/json/list.json")) {
        return new Response(JSON.stringify(listResponse), { status: 200 });
      }
      if (url.endsWith("/page/1.html")) {
        return new Response(articleHtml, { status: 200 });
      }
      if (url === "https://example.com/p-a") {
        return new Response(pokemonHtml, { status: 200 });
      }
      if (url === "https://api.netlify.com/api/v1/sites/site-123/deploys" && init?.method === "POST") {
        const payload = JSON.parse(String(init.body));
        createDeploySha1 = payload.files["/map.json"];
        return new Response(JSON.stringify({ id: "deploy-1", required: [createDeploySha1] }), { status: 200 });
      }
      if (url === "https://api.netlify.com/api/v1/deploys/deploy-1/files/map.json" && init?.method === "PUT") {
        const body = init.body;
        if (body instanceof Uint8Array) {
          uploadedBody = new TextDecoder().decode(body);
        }
        return new Response("", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    await scraper.deployToNetlify();

    expect(createDeploySha1).not.toBeNull();
    expect(uploadedBody).not.toBeNull();
    const uploaded = JSON.parse(uploadedBody!);
    expect(uploaded.seasons.map((s: { season: string }) => s.season)).toEqual(["M-1"]);
    expect(uploaded.regulations["M-A"]).toEqual({
      url: "https://example.com/p-a",
      pokemons: [{ id: "0003-000", name: "フシギバナ" }],
    });
  });
});
