/**
 * The iterators behind the `...All` methods: every item of every page, asking for the next page
 * while the API says there is one (sdks/SPEC.md, Methods).
 */

/** What an iterator reads from a page. */
export interface PageView<Item> {
  hasMore: boolean | null | undefined;
  items: readonly Item[];
  nextCursor: string | null | undefined;
}

/**
 * Every item of every page: `load` fetches a page, with no cursor for the first, and `view` reads
 * it. The next page is asked for while `hasMore` is true and the next cursor is non-empty, and
 * never with a cursor already sent, the cursor of `first` (the query or body the caller began
 * with) included.
 *
 * It is an async generator, so nothing runs until the first page is asked for (a call with a
 * null query fails there, not when it is made), pages are asked for one at a time even when
 * `next()` is called again before the last call settles, and it is used once: call the method
 * again to start over.
 */
export async function* paginate<Page, Item>(
  load: (cursor: string | undefined) => Promise<Page>,
  view: (page: Page) => PageView<Item>,
  first?: { readonly cursor?: string | null } | null
): AsyncGenerator<Item, void, undefined> {
  for await (const page of new Pages(load, view, first?.cursor)) {
    yield* page.items;
  }
}

/** The same parameters with the cursor set and the keys `drop` names left out, or the parameters themselves for the first page. */
export function withCursor<T extends { cursor?: string | null }>(params: T, cursor: string | undefined, drop: readonly (keyof T & string)[] = []): T {
  if (cursor === undefined) {
    return params;
  }
  const kept = Object.entries(params).filter(([key]) => !(drop as readonly string[]).includes(key));
  return { ...Object.fromEntries(kept), cursor } as T;
}

/** The pages of one pass, each asked for only once the one before it has been read. */
class Pages<Page, Item> implements AsyncIterator<PageView<Item>, undefined>, AsyncIterable<PageView<Item>> {
  readonly #load: (cursor: string | undefined) => Promise<Page>;
  readonly #view: (page: Page) => PageView<Item>;
  readonly #sent = new Set<string>();
  /** The next page's cursor: undefined for the first page, and null once there is no next page. */
  #cursor: string | null | undefined;

  constructor(load: (cursor: string | undefined) => Promise<Page>, view: (page: Page) => PageView<Item>, start: string | null | undefined) {
    this.#load = load;
    this.#view = view;
    if (start) {
      this.#sent.add(start);
    }
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async next(): Promise<IteratorResult<PageView<Item>, undefined>> {
    const cursor = this.#cursor;
    if (cursor === null) {
      return { done: true, value: undefined };
    }
    const page = this.#view(await this.#load(cursor));
    const next = page.nextCursor;
    if (page.hasMore && next && !this.#sent.has(next)) {
      this.#sent.add(next);
      this.#cursor = next;
    } else {
      this.#cursor = null;
    }
    return { done: false, value: page };
  }
}
