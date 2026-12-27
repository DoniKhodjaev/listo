import type { CSSProperties } from 'react';
import envelope from '@phosphor-icons/core/regular/envelope-simple.svg?raw';
import phone from '@phosphor-icons/core/regular/device-mobile.svg?raw';
import share from '@phosphor-icons/core/regular/share.svg?raw';
import textAa from '@phosphor-icons/core/regular/text-aa.svg?raw';
import user from '@phosphor-icons/core/regular/user.svg?raw';
import arrowsOut from '@phosphor-icons/core/regular/arrows-out-simple.svg?raw';
import arrowClockwise from '@phosphor-icons/core/regular/arrow-clockwise.svg?raw';
import arrowCounter from '@phosphor-icons/core/regular/arrow-counter-clockwise.svg?raw';
import arrowsDownUp from '@phosphor-icons/core/regular/arrows-down-up.svg?raw';
import arrowDown from '@phosphor-icons/core/regular/arrow-down.svg?raw';
import arrowUp from '@phosphor-icons/core/regular/arrow-up.svg?raw';
import arrowBendUpLeft from '@phosphor-icons/core/regular/arrow-u-up-left.svg?raw';
import arrowBendUpRight from '@phosphor-icons/core/regular/arrow-u-up-right.svg?raw';
import arrowUpRight from '@phosphor-icons/core/regular/arrow-up-right.svg?raw';
import alignLeft from '@phosphor-icons/core/regular/text-align-left.svg?raw';
import alignCenter from '@phosphor-icons/core/regular/text-align-center.svg?raw';
import alignRight from '@phosphor-icons/core/regular/text-align-right.svg?raw';
import alignJustify from '@phosphor-icons/core/regular/text-align-justify.svg?raw';
import objLeft from '@phosphor-icons/core/regular/align-left.svg?raw';
import objCenter from '@phosphor-icons/core/regular/align-center-horizontal.svg?raw';
import objRight from '@phosphor-icons/core/regular/align-right.svg?raw';
import objTop from '@phosphor-icons/core/regular/align-top.svg?raw';
import objMiddle from '@phosphor-icons/core/regular/align-center-vertical.svg?raw';
import objBottom from '@phosphor-icons/core/regular/align-bottom.svg?raw';
import crop from '@phosphor-icons/core/regular/crop.svg?raw';
import clipboard from '@phosphor-icons/core/regular/clipboard.svg?raw';
import drop from '@phosphor-icons/core/regular/drop-half-bottom.svg?raw';
import files from '@phosphor-icons/core/regular/files.svg?raw';
import calendar from '@phosphor-icons/core/regular/calendar-blank.svg?raw';
import books from '@phosphor-icons/core/regular/books.svg?raw';
import bookOpen from '@phosphor-icons/core/regular/book-open.svg?raw';
import bookmark from '@phosphor-icons/core/regular/bookmark-simple.svg?raw';
import camera from '@phosphor-icons/core/regular/camera.svg?raw';
import caretDown from '@phosphor-icons/core/regular/caret-down.svg?raw';
import caretLeft from '@phosphor-icons/core/regular/caret-left.svg?raw';
import caretRight from '@phosphor-icons/core/regular/caret-right.svg?raw';
import caretUp from '@phosphor-icons/core/regular/caret-up.svg?raw';
import check from '@phosphor-icons/core/regular/check.svg?raw';
import checkBold from '@phosphor-icons/core/bold/check-bold.svg?raw';
import checkCircle from '@phosphor-icons/core/regular/check-circle.svg?raw';
import contrast from '@phosphor-icons/core/regular/circle-half.svg?raw';
import copy from '@phosphor-icons/core/regular/copy.svg?raw';
import cornersIn from '@phosphor-icons/core/regular/corners-in.svg?raw';
import cornersOut from '@phosphor-icons/core/regular/corners-out.svg?raw';
import cursor from '@phosphor-icons/core/regular/cursor.svg?raw';
import cursorText from '@phosphor-icons/core/regular/cursor-text.svg?raw';
import dots from '@phosphor-icons/core/regular/dots-three-vertical.svg?raw';
import dotsSix from '@phosphor-icons/core/regular/dots-six-vertical.svg?raw';
import download from '@phosphor-icons/core/regular/download-simple.svg?raw';
import eraser from '@phosphor-icons/core/regular/eraser.svg?raw';
import eye from '@phosphor-icons/core/regular/eye.svg?raw';
import eyeSlash from '@phosphor-icons/core/regular/eye-slash.svg?raw';
import eyedropper from '@phosphor-icons/core/regular/eyedropper.svg?raw';
import file from '@phosphor-icons/core/regular/file.svg?raw';
import filePlus from '@phosphor-icons/core/regular/file-plus.svg?raw';
import flipH from '@phosphor-icons/core/regular/flip-horizontal.svg?raw';
import flipV from '@phosphor-icons/core/regular/flip-vertical.svg?raw';
import floppy from '@phosphor-icons/core/regular/floppy-disk.svg?raw';
import folder from '@phosphor-icons/core/regular/folder-open.svg?raw';
import gear from '@phosphor-icons/core/regular/gear-six.svg?raw';
import hand from '@phosphor-icons/core/regular/hand.svg?raw';
import highlighter from '@phosphor-icons/core/regular/highlighter.svg?raw';
import image from '@phosphor-icons/core/regular/image.svg?raw';
import info from '@phosphor-icons/core/regular/info.svg?raw';
import lasso from '@phosphor-icons/core/regular/lasso.svg?raw';
import link from '@phosphor-icons/core/regular/link-simple.svg?raw';
import list from '@phosphor-icons/core/regular/list.svg?raw';
import listDashes from '@phosphor-icons/core/regular/list-dashes.svg?raw';
import lock from '@phosphor-icons/core/regular/lock-simple.svg?raw';
import lockOpen from '@phosphor-icons/core/regular/lock-simple-open.svg?raw';
import magnifier from '@phosphor-icons/core/regular/magnifying-glass.svg?raw';
import minus from '@phosphor-icons/core/regular/minus.svg?raw';
import moon from '@phosphor-icons/core/regular/moon.svg?raw';
import note from '@phosphor-icons/core/regular/chat-centered-text.svg?raw';
import pause from '@phosphor-icons/core/regular/pause.svg?raw';
import pen from '@phosphor-icons/core/regular/pen-nib.svg?raw';
import pencil from '@phosphor-icons/core/regular/pencil-simple.svg?raw';
import play from '@phosphor-icons/core/regular/play.svg?raw';
import plus from '@phosphor-icons/core/regular/plus.svg?raw';
import printer from '@phosphor-icons/core/regular/printer.svg?raw';
import prohibit from '@phosphor-icons/core/regular/prohibit.svg?raw';
import scan from '@phosphor-icons/core/regular/scan.svg?raw';
import scissors from '@phosphor-icons/core/regular/scissors.svg?raw';
import selection from '@phosphor-icons/core/regular/selection-all.svg?raw';
import shapes from '@phosphor-icons/core/regular/shapes.svg?raw';
import ruler from '@phosphor-icons/core/regular/ruler.svg?raw';
import lineSegments from '@phosphor-icons/core/regular/line-segments.svg?raw';
import polygon from '@phosphor-icons/core/regular/polygon.svg?raw';
import sidebar from '@phosphor-icons/core/regular/sidebar-simple.svg?raw';
import signature from '@phosphor-icons/core/regular/signature.svg?raw';
import sliders from '@phosphor-icons/core/regular/sliders-horizontal.svg?raw';
import squares from '@phosphor-icons/core/regular/squares-four.svg?raw';
import spinner from '@phosphor-icons/core/regular/spinner-gap.svg?raw';
import splitH from '@phosphor-icons/core/regular/square-split-horizontal.svg?raw';
import stack from '@phosphor-icons/core/regular/stack.svg?raw';
import stackBack from '@phosphor-icons/core/regular/selection-background.svg?raw';
import stackFront from '@phosphor-icons/core/regular/selection-foreground.svg?raw';
import stamp from '@phosphor-icons/core/regular/stamp.svg?raw';
import star from '@phosphor-icons/core/regular/star.svg?raw';
import starFill from '@phosphor-icons/core/fill/star-fill.svg?raw';
import stop from '@phosphor-icons/core/regular/stop.svg?raw';
import sun from '@phosphor-icons/core/regular/sun.svg?raw';
import textB from '@phosphor-icons/core/regular/text-b.svg?raw';
import textI from '@phosphor-icons/core/regular/text-italic.svg?raw';
import textS from '@phosphor-icons/core/regular/text-strikethrough.svg?raw';
import textT from '@phosphor-icons/core/regular/text-t.svg?raw';
import textU from '@phosphor-icons/core/regular/text-underline.svg?raw';
import textbox from '@phosphor-icons/core/regular/textbox.svg?raw';
import trash from '@phosphor-icons/core/regular/trash.svg?raw';
import upload from '@phosphor-icons/core/regular/upload-simple.svg?raw';
import warning from '@phosphor-icons/core/regular/warning.svg?raw';
import x from '@phosphor-icons/core/regular/x.svg?raw';

const set = {
  arrowsOut, arrowsDownUp, arrowClockwise, arrowCounter, arrowDown, arrowUp, undo: arrowBendUpLeft, redo: arrowBendUpRight, arrowUpRight, alignLeft, alignCenter, alignRight, alignJustify,
  envelope, phone, share, textAa, user, objLeft, objCenter, objRight, objTop, objMiddle, objBottom, crop, calendar, clipboard, drop, files,
  bookOpen, books, bookmark, camera, caretDown, caretLeft, caretRight, caretUp, check, checkBold, checkCircle, contrast, copy, cornersIn, cornersOut, cursor, cursorText, dots, dotsSix, download, eraser, eye, eyeSlash,
  eyedropper, file, filePlus, flipH, flipV, floppy, folder, gear, hand, highlighter, image, info, lasso, link, list, listDashes, lock, lockOpen, magnifier, minus,
  moon, note, pause, pen, pencil, play, plus, printer, prohibit, scan, scissors, selection, shapes, ruler, lineSegments, polygon, sidebar, signature, sliders, spinner, splitH, squares, stack, stackBack,
  stackFront, stamp, star, starFill, stop, sun, textB, textI, textS, textT, textU, textbox, trash, upload, warning, x,
};

export type IconName = keyof typeof set;

const body = Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, '')])) as Record<IconName, string>;

export function Icon({ name, size = 18, style, className }: { name: IconName; size?: number; style?: CSSProperties; className?: string }) {
  return <svg className={'icon' + (className ? ' ' + className : '')} width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" style={style} dangerouslySetInnerHTML={{ __html: body[name] }} />;
}
