"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@animate-ui/react/primitives/base-ui/dialog"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { IconTooltip } from "@/components/ui/tooltip"
import { XIcon } from "lucide-react"

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-(--scrim)",
        className
      )}
      {...props}
    />
  )
}

/** Whether the header draws the close button; set by `DialogContent`. */
const ShowCloseContext = React.createContext(false)

/** The first thing to type in or press, past the close button (which comes first in the DOM). */
function firstField(popup: HTMLElement | null) {
  const focusable = popup?.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]")
  return Array.from(focusable ?? []).find(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled, [data-slot=dialog-close]") &&
      el.getClientRects().length > 0
  )
}

/** Needs a `DialogHeader` inside it, which is what holds the close button. */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
}) {
  const popupRef = React.useRef<HTMLDivElement>(null)

  // A focused text input always matches :focus-visible, so autofocusing the first
  // field draws a ring on it and makes it look bulkier than its neighbours. Focus
  // the panel instead unless the dialog was opened from the keyboard, where landing
  // on the first field is what a keyboard user expects. (Base UI already does this
  // for touch.)
  const initialFocus = React.useCallback(
    (openType: string) => (openType === "keyboard" ? (firstField(popupRef.current) ?? true) : popupRef.current),
    []
  )

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        ref={popupRef}
        initialFocus={initialFocus}
        data-slot="dialog-content"
        // Kept inside the safe area. The app is laid out under the status bar and home
        // indicator (`viewportFit: 'cover'`, standalone on iOS), so a tall form sized to
        // `100dvh - 2rem` and centred on the screen put its top — the close button — under
        // the clock and the Dynamic Island. Short dialogs never reached that far, which is
        // why only some did it. The height takes both insets off, and the centre moves down
        // by half their difference so the dialog centres in the space that is left.
        className={cn(
          "panel-surface fixed top-[calc(50%_+_(env(safe-area-inset-top)_-_env(safe-area-inset-bottom))_/_2)] left-1/2 z-50 flex max-h-[calc(100dvh_-_2rem_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom))] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl text-body-sm text-popover-foreground outline-none sm:max-w-md",
          className
        )}
        {...props}
      >
        {/* The body scrolls, not the popup, so the header can stick to the top of it. */}
        <div data-slot="dialog-body" className="grid min-h-0 gap-5 overflow-y-auto overscroll-contain p-5 sm:p-6">
          <ShowCloseContext value={showCloseButton}>{children}</ShowCloseContext>
        </div>
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

/** Pinned to the top of the dialog while a long form scrolls under it. It bleeds out over
 *  the body's padding (negative margins, matching padding back) and carries the popup's own
 *  background, so rows sliding up are hidden behind it rather than showing through. The
 *  negative `top` is that padding too: a sticky box stops at the padding edge, which would
 *  leave a strip above it for the rows to show through.
 *
 *  The close button lives in here, not beside the scrolling body. Out there it was a layer of
 *  its own over the scroller, and Safari left it unpainted after the opening animation until a
 *  touch or a scroll, in every dialog tall enough to scroll. */
function DialogHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  const showClose = React.use(ShowCloseContext)
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        "sticky -top-5 z-10 -mx-5 -mt-5 -mb-3 flex flex-col gap-2 bg-popover px-5 pt-5 pr-17 pb-3 sm:-top-6 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6 sm:pr-18",
        className
      )}
      {...props}
    >
      {children}
      {showClose && (
        <IconTooltip label="Close">
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="secondary"
                className="absolute top-4 right-4 sm:top-5 sm:right-5"
                size="icon"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        </IconTooltip>
      )}
    </div>
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading pt-1.5 text-display-xs leading-[1.25] font-semibold tracking-[-0.02em]",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-body-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
