import { createChange, createTransfer, definePrimitive, type TransferDraft, type TransferLists } from "@ui-sdk/core"

export type BoardMove = { key: string; from: string; to: string }
type BoardOptions = {
  /** The cards of every column, in order. The owner moves a card by passing new lists. */
  lists: TransferLists
  /** What screen readers hear for a column and for a card. */
  columnNames: Record<string, string>
  cardNames: Record<string, string>
  /** Whether a card may go to a column. */
  accepts?: (card: string, column: string) => boolean
  readOnly?: boolean
  onListsChange?: (lists: TransferLists, details: BoardMove) => void
}
type BoardState = { lists: TransferLists; moving: TransferDraft | null }

/** Columns of cards. A card is dragged with a mouse or pen, or picked up with Space and moved with the arrow keys. */
export const board = definePrimitive({
  name: "board",
  options: {
    lists: "value",
    columnNames: "value",
    cardNames: "value",
    accepts: "action",
    readOnly: "boolean",
    onListsChange: "callback",
  },
  controlled: ["lists"],
  state: (options: BoardOptions): BoardState => ({ lists: options.lists, moving: null }),
  sync: (options) => ({ lists: options.lists }),
  api: (context) => {
    const change = createChange(context)
    const options = () => context.options()
    return {
      transfer: createTransfer<BoardState>(context, {
        key: "lists",
        draft: "moving",
        // The order inside a column has no meaning, so a card dropped where it came from is not a change.
        set: (lists, details) => details.from !== details.to && change("lists", lists, details),
        accepts: (card, column) =>
          context.store.get().lists[column]?.includes(card) || (options().accepts?.(card, column) ?? true),
        disabled: () => !!options().readOnly,
        label: (card) => options().cardNames[card],
        listLabel: (column) => options().columnNames[column],
      }),
    }
  },
  slots: (slot) => ({
    root: slot({}),
    column: slot<{ value: string }, { cards: string[] }>({
      props: { value: "string" },
      state: (state, { key, api }) => ({ cards: api.transfer.lists(state)[key] ?? [] }),
      attrs: (state, { key }) => ({ "data-over": state.moving && state.moving.lists[key]?.includes(state.moving.key) ? "" : undefined }),
      bind: (el, { api, key }) => api.transfer.bindList(el, key),
    }),
    card: slot<{ value: string }>({
      props: { value: "string" },
      attrs: (state, { key, api }) => ({
        "data-moving": api.transfer.moving(state, key) ? "" : undefined,
        "data-dragging": api.transfer.dragging(state, key) ? "" : undefined,
      }),
      on: {
        keydown: (event, { el, api, key }) => {
          // Space on a button inside the card presses that button.
          if (event.target === el) api.transfer.keydown(event, key)
        },
        pointerdown: (event, { api, key }) => {
          // A finger scrolls the page; on a phone the buttons on the card move it.
          if (event.pointerType !== "touch") api.transfer.pointerdown(event, key)
        },
      },
      bind: (el, { api, key }) => api.transfer.bindItem(el, key),
    }),
  }),
})
