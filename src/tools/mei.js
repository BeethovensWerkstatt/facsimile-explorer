import { boundingboxDefaultControlpoints } from '@/tools'
import { uuid } from '@/tools/uuid.js'
import { getOsdRects } from '@/tools/facsimileHelpers.js'
// import store from '@/store'
const parser = new DOMParser()

/**
 * MEI version tag
 */
export const MEIversion = '5.0'

const rawSelectables = [
  'note',
  'chord',
  'syl',
  'rest',
  'mRest',
  'beam',
  'beamSpan',
  'artic',
  'accid',
  'clef',
  'slur',
  'tie',
  'curve',
  'dynam',
  'dir',
  'keyAccid',
  'meterSig',
  'barLine',
  'dots',
  'hairpin',
  'trill',
  'tempo',
  'pedal',
  'fing',
  'fermata',
  'octave',
  'f',
  'tuplet',
  'mRpt',
  'halfmRpt',
  'beatRpt',
  'bTrem',
  'fTrem',
  'gliss'
  // 'staff',
  // 'measure'
]
const clsSelectables = []
rawSelectables.forEach(elem => {
  clsSelectables.push('.' + elem + ':not(.bounding-box)')
})
export const CSSselectables = clsSelectables.join(', ')

/**
 * generates a diplomatic transcription from a given annotated transcription and a list of shapes
 * @param {*} annotElem the annotated transcription to be converted
 * @param {*} shapes the shapes to be converted
 * @param {*} bbox the bounding box of the annotated transcription in mm and px
 * @param {*} svgPath the path to the SVG file containing the shapes
 * @param {*} correspPath the path to the corresponding diplomatic transcription
 * @param {*} annotElemRef the reference to the annotated element, used for dots
 * @returns the generated diplomatic transcription
 */
export function generateDiplomaticElement (annotElem, shapes, bbox, svgPath, correspPath, annotElemRef, specialModes) {
  const origName = annotElem.localName
  let name = annotElem.localName

  console.log(6883, annotElem, shapes, bbox, svgPath, correspPath, annotElemRef)

  if (name === 'beam') {
    name = 'line'
  } else if (name === 'measure') {
    if (annotElemRef.context === 'repeatDot') {
      name = 'dot'
    } else {
      name = 'barLine'
    }
  } else if (name === 'staff') {
    switch (annotElemRef.name) {
      case 'keyAccid':
        name = 'accid'
        break
      default:
        name = annotElemRef.name
    }
  } else if (name === 'note' && annotElem.parentNode.localName === 'chord' && annotElemRef.name !== 'dots') {
    name = 'chord'
    annotElemRef.id = annotElem.parentNode.getAttribute('xml:id')
  } else if ((name === 'note' || name === 'rest') && annotElemRef.name === 'dots') {
    name = 'dot'
  } else if (name === 'keyAccid') {
    name = 'accid'
  } else if (name === 'tie' || name === 'slur') {
    name = 'curve'
  } else if (specialModes && specialModes.pitchClarificationLetter) {
    name = 'metaMark'
  } else if (name === 'syl') {
    name = 'word'
  } else if (name === 'mRest') {
    name = 'rest'
  } else if (name === 'tuplet') {
    name = 'num'
  } else if (name === 'mRpt' || name === 'halfmRpt' || name === 'beatRpt' || name === 'bTrem' || name === 'fTrem' || name === 'gliss') {
    name = 'line'
  }

  const elem = document.createElementNS('http://www.music-encoding.org/ns/mei', name)
  elem.setAttribute('xml:id', 'd' + uuid())
  elem.setAttribute('x', bbox.mm.x)

  const facs = []
  shapes.forEach(shape => {
    if (shape.hasAttribute('id')) {
      facs.push(svgPath + '#' + shape.getAttribute('id'))
    } else {
      console.warn('WARNING: Spotted a shape without an ID:', shape)
    }
  })
  elem.setAttribute('facs', facs.join(' '))
  // elem.setAttribute('corresp', annotElem.getAttribute('xml:id'))

  const existingCorresp = annotElem.getAttribute('corresp')
  const newCorresp = correspPath + elem.getAttribute('xml:id')
  const corresp = existingCorresp ? existingCorresp + ' ' + newCorresp : newCorresp
  if (annotElem.hasAttribute('dots') && annotElemRef.name === 'dots' && (annotElem.localName === 'note' || annotElem.localName === 'rest')) {
    const count = +annotElem.getAttribute('dots')
    annotElem.removeAttribute('dots')
    for (let i = 0; i < count; i++) {
      const dot = document.createElementNS('http://www.music-encoding.org/ns/mei', 'dot')
      dot.setAttribute('xml:id', 'd' + uuid())
      if (i === 0) {
        dot.setAttribute('corresp', newCorresp)
      }
      annotElem.appendChild(dot)
    }
  } else if (specialModes && specialModes.pitchClarificationLetter) {
    // Pitch Clarification Letters actually need a @corresp on the note they are clarifying, or an InfoBox won't be able to inform about them properly…
    annotElem.setAttribute('corresp', corresp)
  } else if (name === 'dot' && annotElemRef.name === 'dots' && (annotElemRef.localName === 'note' || annotElemRef.localName === 'rest')) {
    // TODO: search dot children of the note/rest and add the corresp to the right one (e.g. in case of multiple dots)
    const dotElems = annotElem.querySelectorAll('dot')
    let dotidx = Array.from(dotElems).findIndex(dot => !dot.hasAttribute('corresp')) // find first dot element without corresp
    if (dotidx === -1) {
      console.warn('no dot element without corresp found, this should not happen!', dotElems)
      dotidx = dotElems.length - 1 // fallback to first last element
    }
    const dotElem = dotElems[dotidx]
    dotElem.setAttribute('corresp', corresp)
    console.log('setting corresp on dot element', dotElem)
    const refs = dotElem.getAttribute('corresp') ? dotElem.getAttribute('corresp').split(' ') : []
    refs.push(newCorresp)
    dotElem.setAttribute('corresp', refs.join(' '))
  } else {
    annotElem.setAttribute('corresp', corresp)
  }

  if (name === 'note') {
    getDiplomaticNote(annotElem, elem, bbox)
  } else if (name === 'rest') {
    getDiplomaticRest(annotElem, elem)
  } else if (name === 'line') {
    if (origName === 'beam') {
      getDiplomaticBeam(annotElem, elem, bbox)
    } else if (origName === 'mRpt' || origName === 'halfmRpt' || origName === 'beatRpt' || origName === 'bTrem' || origName === 'fTrem') {
      getDiplomaticRepeatLine(annotElem, elem, bbox, origName)
    } else if (origName === 'gliss') {
      getDiplomaticGliss(annotElem, elem, bbox, origName)
    }
  } else if (name === 'accid') {
    getDiplomaticAccid(annotElem, elem, annotElemRef)
  } else if (name === 'barLine') {
    getDiplomaticBarline(annotElem, elem, bbox)
  } else if (name === 'dot') {
    if (annotElemRef.context === 'repeatDot') {
      getDiplomaticRepeatDot(annotElem, elem, bbox)
    } else {
      getDiplomaticDot(annotElem, elem)
    }
  } else if (name === 'chord') {
    if (annotElem.localName === 'note') {
      annotElem = annotElem.parentNode
    }
    getDiplomaticChord(annotElem, elem, bbox)
  } else if (name === 'keyAccid') {
    getDiplomaticKeyAccid(annotElem, elem)
  } else if (name === 'meterSig') {
    getDiplomaticMetersig(annotElem, elem, annotElemRef.meter)
  } else if (name === 'clef') {
    getDiplomaticClef(annotElem, elem, annotElemRef.clef)
  } else if (name === 'curve') {
    getDiplomaticCurve(annotElem, elem, bbox)
  } else if (name === 'dynam') {
    getDiplomaticDynam(annotElem, elem, bbox)
  } else if (name === 'tempo') {
    getDiplomaticTempo(annotElem, elem, bbox)
  } else if (name === 'dir') {
    getDiplomaticDir(annotElem, elem, bbox)
  } else if (name === 'fing') {
    getDiplomaticFing(annotElem, elem, bbox)
  } else if (name === 'pedal') {
    getDiplomaticPedal(annotElem, elem, bbox)
  } else if (name === 'octave') {
    getDiplomaticOctave(annotElem, elem, bbox)
  } else if (name === 'fermata') {
    getDiplomaticFermata(annotElem, elem, bbox)
  } else if (name === 'hairpin') {
    getDiplomaticHairpin(annotElem, elem, bbox)
  } else if (name === 'trill') {
    getDiplomaticTrill(annotElem, elem, bbox)
  } else if (name === 'artic') {
    getDiplomaticArtic(annotElem, elem, bbox)
  } else if (name === 'metaMark') {
    if (specialModes && specialModes.pitchClarificationLetter) {
      getPitchClarificationLetter(annotElem, elem, bbox)
    }
  } else if (name === 'word') {
    getDiplomaticWord(annotElem, elem, bbox)
  } else if (name === 'f') {
    getDiplomaticF(annotElem, elem, bbox)
  } else if (name === 'num' && origName === 'tuplet') {
    getDiplomaticTupletNum(annotElem, elem, bbox)
  } else {
    console.warn('TODO: @/tools/mei.js:generateDiplomaticElement() does not yet support ' + name + ' elements')
  }

  return elem
}

const f1 = (n) => parseFloat(parseFloat(n).toFixed(1))
const textAttrs = ({ bbox, staff }) => ({ x: f1(bbox.mm.x), y: f1(bbox.mm.y), width: f1(bbox.mm.w), staff })
const posAttrs = ({ bbox, staff }) => ({ x: f1(bbox.mm.x), y: f1(bbox.mm.y), staff })
const lineAttrs = (func) => ({ bbox, staff }) => ({
  func,
  staff,
  x: f1(bbox.mm.x),
  y: f1(bbox.mm.y + bbox.mm.h),
  x2: f1(bbox.mm.x + bbox.mm.w),
  y2: f1(bbox.mm.y)
})

/**
 * DT element types that can be created from a shape without a corresponding AT element.
 * name: DT element name; control: true for elements that live in the section (not the layer);
 * attrs: attributes (null removes) based on the shape's bbox and the staff; text: placeholder content;
 * addChildren: optional function to add required children
 */
export const standaloneDtTypes = [
  { id: 'note', label: 'Note', name: 'note', attrs: ({ bbox }) => ({ loc: 4, 'head.shape': 'quarter', 'stem.dir': 'up', 'stem.len': Math.round(bbox.vu.h) }) },
  {
    id: 'chord',
    label: 'Chord',
    name: 'chord',
    attrs: ({ bbox }) => ({ 'stem.dir': 'up', 'stem.len': Math.round(bbox.vu.h) }),
    addChildren: (chord) => {
      const note = document.createElementNS('http://www.music-encoding.org/ns/mei', 'note')
      note.setAttribute('xml:id', 'd' + uuid())
      note.setAttribute('loc', 4)
      note.setAttribute('head.shape', 'quarter')
      chord.append(note)
    }
  },
  { id: 'rest', label: 'Rest', name: 'rest', attrs: () => ({ loc: 5, 'glyph.name': 'restQuarter', 'glyph.auth': 'smufl' }) },
  { id: 'accid', label: 'Accidental', name: 'accid', attrs: () => ({ accid: 's', loc: 5 }) },
  { id: 'dot', label: 'Augmentation Dot', name: 'dot', attrs: () => ({ loc: 4, type: 'augmentation' }) },
  { id: 'repeatDot', label: 'Repeat Dot', name: 'dot', attrs: ({ bbox }) => ({ y: f1(bbox.mm.y), type: 'repeat' }) },
  {
    id: 'barLine',
    label: 'Barline',
    name: 'barLine',
    control: true,
    attrs: ({ bbox }) => ({ form: 'single', x: f1(bbox.mm.x + bbox.mm.w), y: f1(bbox.mm.y), x2: f1(bbox.mm.x), y2: f1(bbox.mm.y + bbox.mm.h) })
  },
  { id: 'clef', label: 'Clef', name: 'clef', attrs: () => ({ shape: 'G', line: 2 }) },
  { id: 'meterSig', label: 'Meter Signature', name: 'meterSig', attrs: () => ({ count: 4, unit: 4 }) },
  {
    id: 'curve',
    label: 'Slur / Tie',
    name: 'curve',
    control: true,
    attrs: ({ bbox, staff }) => ({ x: null, staff, bezier: boundingboxDefaultControlpoints(bbox, true).map(c => c.toFixed(2)).join(' ') })
  },
  { id: 'dynam', label: 'Dynamics', name: 'dynam', control: true, attrs: textAttrs, text: '?' },
  {
    id: 'hairpin',
    label: 'Hairpin',
    name: 'hairpin',
    control: true,
    attrs: ({ bbox, staff }) => {
      const centerY = f1(bbox.mm.y + bbox.mm.h / 2)
      return { form: 'cres', staff, x: f1(bbox.mm.x), y: centerY, x2: f1(bbox.mm.x + bbox.mm.w), y2: centerY, opening: f1(bbox.mm.h), 'bw:start.opening': 0 }
    }
  },
  { id: 'tempo', label: 'Tempo', name: 'tempo', control: true, attrs: textAttrs, text: '?' },
  { id: 'dir', label: 'Directive', name: 'dir', control: true, attrs: textAttrs, text: '?' },
  { id: 'word', label: 'Text / Syllable', name: 'word', control: true, attrs: textAttrs, text: '?' },
  { id: 'fing', label: 'Fingering', name: 'fing', control: true, attrs: posAttrs, text: '?' },
  { id: 'f', label: 'Figured Bass', name: 'f', attrs: posAttrs, text: '?' },
  { id: 'pedal', label: 'Pedal', name: 'pedal', control: true, attrs: (p) => ({ ...posAttrs(p), dir: 'down' }) },
  { id: 'octave', label: 'Octave Line', name: 'octave', control: true, attrs: (p) => ({ ...textAttrs(p), dis: 8, 'dis.place': 'above' }) },
  { id: 'fermata', label: 'Fermata', name: 'fermata', control: true, attrs: (p) => ({ ...posAttrs(p), form: 'norm' }) },
  { id: 'trill', label: 'Trill', name: 'trill', control: true, attrs: posAttrs },
  { id: 'artic', label: 'Articulation', name: 'artic', attrs: ({ bbox }) => ({ x: f1(bbox.mm.x), y: f1(bbox.mm.y), artic: 'stacc' }) },
  { id: 'tuplet', label: 'Tuplet Number', name: 'num', attrs: ({ bbox }) => ({ x: f1(bbox.mm.x), y: f1(bbox.mm.y), type: 'tuplet' }), text: '3' },
  { id: 'beam', label: 'Beam', name: 'line', control: true, attrs: lineAttrs('beam') },
  { id: 'repeatLine', label: 'Repeat Line (mRpt etc.)', name: 'line', control: true, attrs: lineAttrs('mRpt') },
  { id: 'gliss', label: 'Glissando', name: 'line', control: true, attrs: lineAttrs('gliss') }
]

/**
 * generates a diplomatic element for a shape without a corresponding annotated element,
 * relying on default values for everything that cannot be derived from the shape.
 * @param {*} type an entry of standaloneDtTypes
 * @param {*} shapes the shapes to be converted
 * @param {*} bbox the bounding box of the shapes in mm and vu
 * @param {*} svgPath the path to the SVG file containing the shapes
 * @param {*} staff the n of the staff the element is placed on
 * @returns the generated diplomatic element
 */
export function generateStandaloneDiplomaticElement (type, shapes, bbox, svgPath, staff) {
  const elem = document.createElementNS('http://www.music-encoding.org/ns/mei', type.name)
  elem.setAttribute('xml:id', 'd' + uuid())
  elem.setAttribute('x', bbox.mm.x)
  elem.setAttribute('facs', shapes.map(shape => svgPath + '#' + shape.getAttribute('id')).join(' '))

  Object.entries(type.attrs({ bbox, staff })).forEach(([key, value]) => {
    if (value === null) {
      elem.removeAttribute(key)
    } else {
      elem.setAttribute(key, value)
    }
  })
  if (type.text) {
    elem.textContent = type.text
  }
  if (type.addChildren) {
    type.addChildren(elem)
  }
  return elem
}

/**
 * translates an annotated note to a diplomatic note
 * @param {*} annotElem the annotated note to be translated
 * @param {*} note the diplomatic note to be translated
 * @param {*} bbox the bounding box of the shapes of the note
 */
function getDiplomaticNote (annotElem, note, bbox) {
  try {
    const loc = getLocAttribute(annotElem)

    note.setAttribute('loc', loc)

    // head shape
    let headshape
    const dur = annotElem.getAttribute('dur')
    if (dur === '1') {
      headshape = 'whole'
    } else if (dur === '2') {
      headshape = 'half'
    } else if (parseInt(dur) >= 4) {
      headshape = 'quarter'
    }
    if (annotElem.hasAttribute('head.shape')) {
      headshape = annotElem.getAttribute('head.shape')
    }
    note.setAttribute('head.shape', headshape)

    // stem direction and length
    if (annotElem.hasAttribute('stem.dir')) {
      note.setAttribute('stem.dir', annotElem.getAttribute('stem.dir'))
      note.setAttribute('stem.len', Math.round(bbox.vu.h))
    } else if (dur !== '1') {
      note.setAttribute('stem.dir', loc < 4 ? 'up' : 'down')
      note.setAttribute('stem.len', Math.round(bbox.vu.h))
    }

    // flags (if any)
    if (parseInt(dur) > 4 && !annotElem.closest('beam')) {
      const flags = Math.log2(parseInt(dur) / 4)
      note.setAttribute('bw:stem.flags', flags)
    }

    // log('diplomatic note:', note)
  } catch (err) {
    console.warn('WARNING: Could not properly generate diplomatic note for ' + annotElem, err)
  }
}

/**
 * translates an annotated rest to a diplomatic rest
 * @param {*} annotElem the annotated rest to be translated
 * @param {*} rest the diplomatic rest to be translated
 */
function getDiplomaticRest (annotElem, rest) {
  try {
    rest.setAttribute('loc', 5)

    let glyphName
    const dur = annotElem.getAttribute('dur')
    if (dur === '1') {
      glyphName = 'restWhole'
    } else if (dur === '2') {
      glyphName = 'restHalf'
    } else if (dur === '4') {
      glyphName = 'restQuarter'
    } else if (dur === '8') {
      glyphName = 'rest8th'
    } else if (dur === '16') {
      glyphName = 'rest16th'
    } else if (dur === '32') {
      glyphName = 'rest32nd'
    } else if (dur === '64') {
      glyphName = 'rest64th'
    } else if (!dur) { // mRest does not have a duration
      glyphName = 'restHalf'
    }

    if (annotElem.hasAttribute('glyph.name')) {
      glyphName = annotElem.getAttribute('glyph.name')
    }
    rest.setAttribute('glyph.name', glyphName)
    rest.setAttribute('glyph.auth', 'smufl')
  } catch (err) {
    console.warn('WARNING: Could not properly generate diplomatic rest for ' + annotElem, err)
  }
}

/**
 * translates an annotated beam to a diplomatic beam
 * @param {*} annotElem the annotated beam to be translated
 * @param {*} beam the diplomatic beam to be translated
 * @param {*} bbox the bounding box of the shapes of the beam
 */
function getDiplomaticBeam (annotElem, beam, bbox) {
  beam.setAttribute('func', 'beam')
  beam.setAttribute('staff', annotElem.closest('staff').getAttribute('n'))
  beam.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  beam.setAttribute('y', (parseFloat(bbox.mm.y) + parseFloat(bbox.mm.h)).toFixed(1))
  beam.setAttribute('x2', (parseFloat(bbox.mm.x) + parseFloat(bbox.mm.w)).toFixed(1))
  beam.setAttribute('y2', (parseFloat(bbox.mm.y)).toFixed(1))
}

/**
 * translates an mRpt etc. to a diplomatic line
 * @param {*} annotElem the annotated beam to be translated
 * @param {*} beam the diplomatic beam to be translated
 * @param {*} bbox the bounding box of the shapes of the mRpt
 */
function getDiplomaticRepeatLine (annotElem, rpt, bbox, elemName) {
  rpt.setAttribute('func', elemName)
  rpt.setAttribute('staff', annotElem.closest('staff').getAttribute('n'))
  rpt.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  rpt.setAttribute('y', (parseFloat(bbox.mm.y) + parseFloat(bbox.mm.h)).toFixed(1))
  rpt.setAttribute('x2', (parseFloat(bbox.mm.x) + parseFloat(bbox.mm.w)).toFixed(1))
  rpt.setAttribute('y2', (parseFloat(bbox.mm.y)).toFixed(1))
}

function getDiplomaticGliss (annotElem, gliss, bbox, elemName) {
  gliss.setAttribute('func', elemName)
  gliss.setAttribute('staff', annotElem.closest('staff')?.getAttribute('n') || '1')
  gliss.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  gliss.setAttribute('y', (parseFloat(bbox.mm.y) + parseFloat(bbox.mm.h)).toFixed(1))
  gliss.setAttribute('x2', (parseFloat(bbox.mm.x) + parseFloat(bbox.mm.w)).toFixed(1))
  gliss.setAttribute('y2', (parseFloat(bbox.mm.y)).toFixed(1))
}

/**
 * translates an annotated accidental to a diplomatic accidental
 * @param {*} annotElem the annotated accidental to be translated
 * @param {*} accid the diplomatic accid to be translated
 */
function getDiplomaticAccid (annotElem, accid, { keySig, keyAccid, keyBase }) {
  // console.log(279, 'getDiplomaticAccid', annotElem, accid, keySig)
  if (keySig) {
    const sharp = keySig >= 0
    accid.setAttribute('accid', sharp ? 's' : 'f')
    // get location of accidental in the range of [3-9] TODO: G-clef ... what about F-Clef?
    const base = keySig < 0 ? 1 : 5
    const fact = keySig < 0 ? 3 : 4
    const loc = (keyBase + base + (keyAccid * fact) - 3) % 7 + 3
    accid.setAttribute('loc', loc)
    // console.log(279, accid)
  } else {
    accid.setAttribute('accid', annotElem.getAttribute('accid'))
    const note = annotElem.closest('note')
    accid.setAttribute('loc', getLocAttribute(note))
  }
}

/**
 * translates an annotated barLine to a diplomatic barLine
 * @param {*} annotElem the annotated barLine to be translated
 * @param {*} barLine the diplomatic barLine to be translated
 */
function getDiplomaticBarline (annotElem, barLine, bbox) {
  barLine.setAttribute('form', 'single')
  barLine.setAttribute('x', (parseFloat(bbox.mm.x) + parseFloat(bbox.mm.w)).toFixed(1))
  barLine.setAttribute('y', bbox.mm.y)
  barLine.setAttribute('x2', (parseFloat(bbox.mm.x)).toFixed(1))
  barLine.setAttribute('y2', (parseFloat(bbox.mm.y) + parseFloat(bbox.mm.h)).toFixed(1))
  // console.log(364, '\n', barLine, '\n', annotElem)
}

/**
 * translates a dot from an annotated note to a diplomatic dot
 * @param {*} annotElem the annotated dot to be translated
 * @param {*} dot the diplomatic dot to be translated
 */
function getDiplomaticDot (annotElem, dot) {
  const loc = getLocAttribute(annotElem)
  dot.setAttribute('loc', loc)
  dot.setAttribute('type', 'augmentation')
}

/**
 * translates a repeat dot from an annotated note to a diplomatic dot
 * @param {*} annotElem the annotated dot to be translated
 * @param {*} dot the diplomatic dot to be translated
 * @param {*} bbox the bounding box of the shapes of the dot
 */
function getDiplomaticRepeatDot (annotElem, dot, bbox) {
  dot.setAttribute('y', bbox.mm.y)
  dot.setAttribute('type', 'repeat')
}

/**
 * translates a dynamic from an annotated note to a diplomatic dynamic
 * @param {*} annotElem the annotated dynam to be translated
 * @param {*} dynam the initial dynam that needs specific treatment
 * @returns the dt:dynam element
 */
function getDiplomaticDynam (annotElem, dynam, bbox) {
  dynam.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  dynam.setAttribute('width', (parseFloat(bbox.mm.w)).toFixed(1))
  dynam.setAttribute('y', bbox.mm.y)
  dynam.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  dynam.innerHTML = annotElem.innerHTML.replace(/\s+/g, ' ').trim()
}

/**
 * translates a tempo from an annotated note to a diplomatic tempo
 * @param {*} annotElem the annotated tempo to be translated
 * @param {*} tempo the initial tempo that needs specific treatment
 * @returns the dt:tempo element
 */
function getDiplomaticTempo (annotElem, tempo, bbox) {
  tempo.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  tempo.setAttribute('width', (parseFloat(bbox.mm.w)).toFixed(1))
  tempo.setAttribute('y', bbox.mm.y)
  tempo.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  tempo.innerHTML = annotElem.innerHTML.replace(/\s+/g, ' ').trim()
}

/**
 * translates a dir from an annotated note to a diplomatic dir
 * @param {*} annotElem the annotated dir to be translated
 * @param {*} dynam the initial dir that needs specific treatment
 * @returns the dt:dir element
 */
function getDiplomaticDir (annotElem, dir, bbox) {
  dir.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  dir.setAttribute('width', (parseFloat(bbox.mm.w)).toFixed(1))
  dir.setAttribute('y', bbox.mm.y)
  dir.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  const dirText = annotElem.innerHTML.replace(/\s+/g, ' ').trim()
  const xml = new DOMParser().parseFromString(`<dir xmlns="http://www.music-encoding.org/ns/mei">${dirText}</dir>`, 'text/xml')
  dir.innerHTML = ''
  dir.append(...Array.from(xml.documentElement.childNodes).map(node => {
    const n = dir.ownerDocument.importNode(node, true)
    if (n.nodeType === Node.ELEMENT_NODE && n.hasAttribute('xmlns') && n.getAttribute('xmlns') === 'http://www.music-encoding.org/ns/mei') {
      n.removeAttribute('xmlns')
    }
    return n
  }))
}

/**
 * translates a fing from an AT to a diplomatic fing(ering)
 * @param {*} annotElem the annotated fing to be translated
 * @param {*} fing the initial fing that needs specific treatment
 * @returns the dt:fing element
 */
function getDiplomaticFing (annotElem, fing, bbox) {
  fing.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  fing.setAttribute('y', bbox.mm.y)
  fing.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  fing.innerHTML = annotElem.innerHTML.replace(/\s+/g, ' ').trim()
}

/**
 * translates a pedal from an AT to a diplomatic pedal
 * @param {*} annotElem the annotated pedal to be translated
 * @param {*} pedal the initial pedal that needs specific treatment
 * @returns the dt:pedal element
 */
function getDiplomaticPedal (annotElem, pedal, bbox) {
  pedal.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  pedal.setAttribute('y', bbox.mm.y)
  pedal.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  pedal.setAttribute('dir', annotElem.getAttribute('dir'))
}

/**
 * translates an octave from an AT to a diplomatic octave
 * @param {*} annotElem the annotated octave to be translated
 * @param {*} octave the initial octave that needs specific treatment
 * @returns the dt:octave element
 */
function getDiplomaticOctave (annotElem, octave, bbox) {
  octave.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  octave.setAttribute('y', bbox.mm.y)
  octave.setAttribute('width', (parseFloat(bbox.mm.w)).toFixed(1))
  octave.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  octave.setAttribute('dis', annotElem.getAttribute('dis'))
  octave.setAttribute('dis.place', annotElem.getAttribute('dis.place'))
  if (annotElem.hasAttribute('extender')) {
    octave.setAttribute('extender', annotElem.getAttribute('extender'))
  }
}

/**
 * translates a fermata from an AT to a diplomatic fermata
 * @param {*} annotElem the annotated fermata to be translated
 * @param {*} fermata the initial fermata that needs specific treatment
 * @returns the dt:fermata element
 */
function getDiplomaticFermata (annotElem, fermata, bbox) {
  fermata.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  fermata.setAttribute('y', bbox.mm.y)
  fermata.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  fermata.setAttribute('form', annotElem.getAttribute('form'))
}

/**
 * translates a trill from an annotated note to a diplomatic trill
 * @param {*} annotElem the annotated trill to be translated
 * @param {*} trill the initial trill that needs specific treatment
 * @returns the dt:trill element
 */
function getDiplomaticTrill (annotElem, trill, bbox) {
  trill.setAttribute('x', +bbox.mm.x.toFixed(1))
  trill.setAttribute('y', +bbox.mm.y.toFixed(1))
  trill.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
}

/**
 * translates an artic from an annotated note to a diplomatic artic
 * @param {*} annotElem the annotated artic to be translated
 * @param {*} artic the initial artic that needs specific treatment
 * @returns the dt:artic element
 */
function getDiplomaticArtic (annotElem, artic, bbox) {
  artic.setAttribute('x', +bbox.mm.x.toFixed(1))
  artic.setAttribute('y', +bbox.mm.y.toFixed(1))
  artic.setAttribute('artic', annotElem.getAttribute('artic'))
}

/**
 * translates a tuplet number from an annotated tuplet to a diplomatic tuplet number
 * @param {*} annotElem the annotated tuplet to be translated
 * @param {*} tuplet the initial tuplet that needs specific treatment
 * @returns the dt:num element
 */
function getDiplomaticTupletNum (annotElem, tuplet, bbox) {
  tuplet.setAttribute('x', +bbox.mm.x.toFixed(1))
  tuplet.setAttribute('y', +bbox.mm.y.toFixed(1))
  tuplet.setAttribute('type', 'tuplet')

  const num = annotElem.getAttribute('num')
  const numbase = annotElem.getAttribute('numbase')
  const numFormat = annotElem.getAttribute('num.format')

  if (numFormat === 'ratio' && num && numbase) {
    tuplet.textContent = num + ':' + numbase
  } else {
    tuplet.textContent = num
  }
}

/**
 * generates a diplomatic hairpin
 * @param {*} annotElem the annotated hairpin to be translated
 * @param {*} hairpin the initial hairpin that needs specific treatment
 * @param {*} bbox the bounding box of the annotated transcription in mm and px
 * @returns the dt:dir element
 */
function getDiplomaticHairpin (annotElem, hairpin, bbox) {
  hairpin.setAttribute('form', annotElem.getAttribute('form') || 'cres')

  const centerY = (bbox.mm.y + bbox.mm.h / 2).toFixed(1)
  const opening = bbox.mm.h.toFixed(1)
  hairpin.setAttribute('staff', annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0])
  hairpin.removeAttribute('x')
  hairpin.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  hairpin.setAttribute('y', centerY)
  hairpin.setAttribute('x2', (parseFloat(bbox.mm.x) + parseFloat(bbox.mm.w)).toFixed(1))
  hairpin.setAttribute('y2', centerY)
  hairpin.setAttribute('opening', opening)
  hairpin.setAttribute('bw:start.opening', 0)
}

/**
 * translates a chord to a diplomatic chord
 * @param {*} annotElem the annotated chord to be translated
 * @param {*} chord the diplomatic chord to be translated
 */
function getDiplomaticChord (annotElem, chord, bbox) {
  const correspPrefix = annotElem.getAttribute('corresp') || annotElem.querySelector('*[corresp]').getAttribute('corresp')
  const correspPath = correspPrefix.split('#')[0] + '#'
  annotElem.setAttribute('corresp', correspPath + chord.getAttribute('xml:id'))

  let dur = annotElem.getAttribute('dur')
  const durs = annotElem.querySelectorAll('*[dur]')
  for (const d of durs) {
    if (!dur) {
      dur = d.getAttribute('dur')
    } else if (d.hasAttribute('dur') && d.getAttribute('dur') !== dur) {
      console.warn('getDiplomaticChord(): inconsistent duration in chord!', annotElem)
    }
  }

  // chord.setAttribute('dur', dur)
  // annotElem is the chord element. If stem.dir is not set here, stemdir will be null
  let stemdir = annotElem.getAttribute('stem.dir')
  const notes = annotElem.querySelectorAll('note')
  notes.forEach((note, i) => {
    const diploNote = document.createElementNS('http://www.music-encoding.org/ns/mei', 'note')
    diploNote.setAttribute('xml:id', 'd' + uuid())

    getDiplomaticNote(note, diploNote, bbox)
    if (diploNote.hasAttribute('bw:stem.flags')) {
      diploNote.removeAttribute('bw:stem.flags')
    }
    if (note.hasAttribute('staff')) {
      diploNote.setAttribute('staff', note.getAttribute('staff'))
    }
    note.setAttribute('corresp', correspPath + diploNote.getAttribute('xml:id'))
    chord.append(diploNote)
    // if stem.dir is not set in chord element look into notes
    if (stemdir !== 'up' && stemdir !== 'down' && note.hasAttribute('stem.dir')) {
      stemdir = note.getAttribute('stem.dir')
    }
    /*
    if (i === 0 && !annotElem.hasAttribute('stem.dir')) {
      chord.setAttribute('stem.dir', note.getAttribute('stem.dir'))
    } else if (annotElem.hasAttribute('stem.dir')) {
      chord.setAttribute('stem.dir', annotElem.getAttribute('stem.dir'))
    }
    */
    diploNote.removeAttribute('stem.dir')
    diploNote.removeAttribute('stem.len')
  })

  if (stemdir === 'up' || stemdir === 'down') {
    chord.setAttribute('stem.dir', stemdir)
    const minLoc = Math.min(...Array.from(chord.querySelectorAll('note')).map(note => parseInt(note.getAttribute('loc'))))
    const maxLoc = Math.max(...Array.from(chord.querySelectorAll('note')).map(note => parseInt(note.getAttribute('loc'))))
    const vuDist = maxLoc - minLoc
    const stemLen = Math.max(bbox.vu.h - vuDist, 0)
    chord.setAttribute('stem.len', Math.round(stemLen))
  }

  // flags (if any)
  if (parseInt(dur) > 4 && !annotElem.closest('beam')) {
    const flags = Math.log2(parseInt(dur) / 4)
    chord.setAttribute('bw:stem.flags', flags)
  }
}

function getDiplomaticKeyAccid (annotElem, keyAccid) {
  const loc = annotElem.getAttribute('loc')
  keyAccid.setAttribute('loc', loc)
  console.log('883 getDiplomaticKeysig', annotElem, keyAccid)
}

function getDiplomaticMetersig (annotElem, metersig, { count, unit }) {
  console.log('getDiplomaticMetersig', annotElem, metersig, count, unit)
  if (count && unit) {
    metersig.setAttribute('count', count)
    metersig.setAttribute('unit', unit)
  } else {
    console.warn('WARNING: Could not determine count or unit for metersig', annotElem, metersig)
  }
}

function getDiplomaticClef (annotElem, clef, annotElementClef) {
  const { shape, line } = annotElementClef || { shape: annotElem.getAttribute('shape'), line: annotElem.getAttribute('line') }
  console.log('getDiplomaticClef', annotElem, clef, shape, line)
  clef.setAttribute('shape', shape)
  clef.setAttribute('line', line)
}

function getDiplomaticCurve (annotElem, curve, bbox) {
  const bboxbezier = boundingboxDefaultControlpoints(bbox, annotElem.getAttribute('curvedir') === 'above')
  curve.removeAttribute('x')
  console.log('getDiplomaticCurve', annotElem, curve, bboxbezier, bbox)
  let staff
  if (annotElem.hasAttribute('staff')) {
    staff = annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0]
  } else if (annotElem.closest('staff')) {
    staff = annotElem.closest('staff').getAttribute('n')
  } else if (annotElem.hasAttribute('startid')) {
    const startElem = annotElem.closest('mei').querySelector('*[*|id="' + annotElem.getAttribute('startid').substring(1) + '"]')
    if (startElem && startElem.closest('staff')) {
      staff = startElem.closest('staff').getAttribute('n')
    } else {
      console.warn('WARNING: Could not determine staff for curve', annotElem, startElem)
    }
  } else {
    staff = 1
  }
  curve.setAttribute('staff', staff)
  curve.setAttribute('bezier', bboxbezier.map(c => c.toFixed(2)).join(' '))
}

/**
 * generates a pitch clarification letter for the given annotated element
 * @param {*} annotElem the annotated element
 * @param {*} metaMark the metaMark element to be modified
 */
function getPitchClarificationLetter (annotElem, metaMark, bbox) {
  try {
    metaMark.setAttribute('function', 'clarification')
    metaMark.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
    metaMark.setAttribute('width', (parseFloat(bbox.mm.w)).toFixed(1))
    metaMark.setAttribute('y', bbox.mm.y)
    const staff = annotElem.closest('staff').getAttribute('n')
    metaMark.setAttribute('staff', staff)

    const pname = annotElem.getAttribute('pname')
    if (pname) {
      const label = pname === 'b' ? 'h' : pname
      metaMark.innerHTML = label
    }
  } catch (err) {
    console.warn('WARNING: Could not properly generate pitch clarification letter for ' + annotElem, err)
  }
}

/**
 * translates a syllable from an annotated transcript to a diplomatic word
 * @param {*} annotElem the annotated syl to be translated
 * @param {*} word the initial word that needs specific treatment
 * @returns the dt:word element
 */
function getDiplomaticWord (annotElem, word, bbox) {
  word.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  word.setAttribute('width', (parseFloat(bbox.mm.w)).toFixed(1))
  word.setAttribute('y', bbox.mm.y)
  word.setAttribute('staff', annotElem.closest('staff').getAttribute('n'))
  word.innerHTML = annotElem.innerHTML.replace(/\s+/g, ' ').trim()
}

/**
 * translates a f marking from an annotated transcript to a diplomatic f
 * @param {*} annotElem the annotated f to be translated
 * @param {*} f the initial f that needs specific treatment
 * @returns the dt:f element
 */
function getDiplomaticF (annotElem, f, bbox) {
  f.setAttribute('x', (parseFloat(bbox.mm.x)).toFixed(1))
  f.setAttribute('y', (parseFloat(bbox.mm.y)).toFixed(1))
  f.setAttribute('staff', annotElem.closest('harm').getAttribute('staff'))
  f.innerHTML = annotElem.innerHTML.replace(/\s+/g, ' ').trim()
}

function getLocAttribute (annotElem) {
  if (!annotElem) {
    console.warn('WARNING: no proper annotElem provided to calculate @loc', annotElem)
    return 5
  }
  if (annotElem.localName === 'rest') {
    return 5
  }
  try {
    let staffN = annotElem.closest('staff').getAttribute('n')
    if (annotElem.hasAttribute('staff')) {
      staffN = annotElem.getAttribute('staff').replace(/\s+/g, ' ').trim().split(' ')[0]
    }
    if (!staffN) {
      console.warn('WARNING: Could not determine staff number for ' + annotElem)
    }
    const music = annotElem.closest('music')
    const currentMeasure = annotElem.closest('measure')
    const measures = [...music.querySelectorAll('measure')]
    const currentMeasureIndex = measures.indexOf(currentMeasure)
    const clefs = [...music.querySelectorAll('staff[n="' + staffN + '"] clef, staffDef[n="' + staffN + '"] clef, staffDef[n="' + staffN + '"][clef\\.line]')]
    const currentMeasureClefs = clefs.filter(clef => clef.closest('measure') === currentMeasure)
    let lastClef

    if (currentMeasureClefs.length > 0) {
      const currentEvent = annotElem.closest('chord') || annotElem
      const currentOnset = getLayerEventOnset(currentEvent)
      lastClef = currentMeasureClefs
        .filter(clef => getLayerEventOnset(clef) <= currentOnset)
        .pop()
    }

    if (!lastClef) {
      lastClef = clefs
        .filter(clef => {
          const clefMeasure = clef.closest('measure')
          if (clefMeasure) {
            return measures.indexOf(clefMeasure) < currentMeasureIndex
          }
          return clef.compareDocumentPosition(annotElem) & Node.DOCUMENT_POSITION_FOLLOWING
        })
        .pop()
    }

    if (!lastClef) {
      console.warn('WARNING: Could not determine last clef for ' + annotElem)
    }

    const clefShape = lastClef.hasAttribute('clef.shape') ? lastClef.getAttribute('clef.shape') : lastClef.getAttribute('shape')
    const clefLine = lastClef.hasAttribute('clef.line') ? lastClef.getAttribute('clef.line') : lastClef.getAttribute('line')
    // const clefDis = lastClef.hasAttribute('clef.dis') ? lastClef.getAttribute('clef.dis') : lastClef.getAttribute('dis')

    const pitches = ['c', 'd', 'e', 'f', 'g', 'a', 'b']
    const pitchValue = pitches.indexOf(annotElem.getAttribute('pname'))
    const octaveValue = parseInt(annotElem.getAttribute('oct'))

    let loc = 4

    if (clefShape === 'G' && clefLine === '2') {
      loc = (octaveValue - 4) * 7 + pitchValue - 2
    } else if (clefShape === 'F' && clefLine === '4') {
      loc = (octaveValue - 3) * 7 + pitchValue + 3
    } else if (clefShape === 'C' && clefLine === '3') {
      // console.log(8936, 'C clef on line 3, treating as G clef on line 2 for loc calculation')
      loc = (octaveValue - 3) * 7 + pitchValue - 3
      // console.log(8936, 'calculated loc for C clef on line 3:', loc)
    }

    // F4 in treble should be 1: (4-4) * 7 + 3 - 2
    // C4 in treble should be -2: (4-4) * 7 + 0 - 2
    // B3 in treble should be -3: (3-4) * 7 + 6 - 2

    // B3 in bass clef should be 9: (3-3) * 7 + 6 + 3
    // C3 in bass clef should be 3: (3-3) * 7 + 0 + 3
    // G2 in bass clef should be 0: (2-3) * 7 + 4 + 3

    return loc
  } catch (err) {
    console.warn('WARNING: Could not properly retrieve the @loc attribute for ' + annotElem + ' ' + annotElem.getAttribute('xml:id'), err)
    return 5
  }
}

function getLayerEventOnset (element) {
  const layer = element.closest('layer')
  let event = element
  while (event.parentElement !== layer) {
    event = event.parentElement
  }

  let onset = 0
  for (let sibling = event.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
    const dur = parseInt(sibling.getAttribute('dur') || sibling.querySelector('note[dur]')?.getAttribute('dur'))
    if (dur) {
      onset += 1 / dur
    }
  }
  return onset
}

/**
 * takes a template for diplomatic transcriptions and initializes it by generating IDs
 * @param {*} diploTemplate the template to be initialized
 * @param {*} filename the filename of the document containing the page where the diplomatic transcription is located
 * @param {*} wzObj the object for the current writing zone
 * @param {*} surfaceId the xml:id of the <surface> on which this writing zone is transcribed
 * @param {*} appVersion the version of the application, as taken from package.json
 * @param {*} affectedStaves the staves that are covered by this diplomatic transcription
 * @returns the initialized template
 */
export async function initializeDiploTrans (filename, wzObj, surfaceId, appVersion, affectedStaves, systemcount) {
  /*
  key words in the (former) template
  APP-VERSION
  CURRENT-DATE
  FILEPATH
  GENDESCWZ-ID
  NEW-ID
  SURFACE-ID
  */
  // console.log('881---------------------> ', affectedStaves, systemcount)
  const genDescWzId = wzObj.id
  const diploTemplate = await fetch('../assets/diplomaticTranscriptTemplate.xml')
    .then(response => response.text())
    .then(xmlString => parser.parseFromString(xmlString, 'application/xml'))

  diploTemplate.getElementsByTagNameNS('*', 'draft')[0].childNodes.forEach(node => {
    if (node.nodeType === Node.COMMENT_NODE) {
      node.remove()
    }
  })

  diploTemplate.querySelectorAll('*[*|id]').forEach(elem => {
    if (elem.getAttribute('xml:id') === '%NEW-ID%') {
      const id = elem.localName.substring(0, 1) + uuid()
      elem.setAttribute('xml:id', id)
    }
  })

  const date = new Date().toISOString().split('T')[0]
  const datePlaceholder = '%CURRENT-DATE%'
  diploTemplate.querySelectorAll('change').forEach(change => {
    if (change.getAttribute('isodate') === datePlaceholder) {
      change.setAttribute('isodate', date)
    }
  })

  diploTemplate.querySelector('application').setAttribute('version', appVersion)

  diploTemplate.querySelector('source').setAttribute('target', '../' + filename + '#' + genDescWzId)
  const pb = diploTemplate.querySelector('pb')
  pb.setAttribute('target', '../' + filename + '#' + surfaceId)
  const draft = diploTemplate.getElementsByTagNameNS('*', 'draft')[0]

  let system = null
  let section = null
  affectedStaves.forEach((obj, i) => {
    // TODO: explicit mapping!
    if (i % systemcount === 0) {
      system = document.createElementNS('https://beethovens-werkstatt.de/ns/meiAdditions', 'system')
      draft.append(system)
      system.setAttribute('xml:id', 's' + uuid())

      const scoreDef = document.createElementNS('http://www.music-encoding.org/ns/mei', 'scoreDef')
      scoreDef.setAttribute('xml:id', 's' + uuid())
      system.append(scoreDef)

      const staffGrp = document.createElementNS('http://www.music-encoding.org/ns/mei', 'staffGrp')
      staffGrp.setAttribute('xml:id', 's' + uuid())
      staffGrp.setAttribute('symbol', 'none')
      staffGrp.setAttribute('bar.thru', 'false')
      scoreDef.append(staffGrp)

      section = document.createElementNS('http://www.music-encoding.org/ns/mei', 'section')
      system.append(section)
      section.setAttribute('xml:id', 's' + uuid())

      for (let j = 0; j < systemcount; j++) {
        const staffDef = document.createElementNS('http://www.music-encoding.org/ns/mei', 'staffDef')
        staffDef.setAttribute('xml:id', 's' + uuid())
        staffDef.setAttribute('n', (j + 1))
        staffDef.setAttribute('lines', 5)
        staffDef.setAttribute('decls', '../' + filename + '#' + affectedStaves[i + j].rastrum.id)
        staffGrp.append(staffDef)

        const staff = document.createElementNS('http://www.music-encoding.org/ns/mei', 'staff')
        staff.setAttribute('n', (j + 1))
        staff.setAttribute('xml:id', 's' + uuid())
        section.append(staff)

        const layer = document.createElementNS('http://www.music-encoding.org/ns/mei', 'layer')
        layer.setAttribute('n', 1)
        layer.setAttribute('xml:id', 'l' + uuid())
        staff.append(layer)
      }
    }
  })

  // add join attributes to connect multiple accolades
  const sections = diploTemplate.querySelectorAll('section')
  if (sections.length > 1) {
    sections.forEach((section, i) => {
      const otherSectionIds = Array.from(sections)
        .filter((s, j) => j !== i)
        .map(s => '#' + s.getAttribute('xml:id'))

      section.setAttribute('join', otherSectionIds.join(' '))
    })
  }

  return diploTemplate
}

/**
 * generates an MEI that will render empty rastrums for a given page
 * @param {*} mei the MEI document containing the page
 * @param {*} surfaceId the xml:id of the <surface> element of the page
 * @returns the MEI document containing the empty rastrums
 */
export async function getEmptyPage (mei, surfaceId) {
  if (!mei || !surfaceId) {
    return null
  }

  const template = await fetch('../assets/emptyPageTemplate.xml')
    .then(response => response.text())
    .then(xmlString => parser.parseFromString(xmlString, 'application/xml'))

  const surface = [...mei.querySelectorAll('surface')].find(s => s.getAttribute('xml:id') === surfaceId)
  const layout = [...mei.querySelectorAll('layout')].find(l => '#' + l.getAttribute('xml:id') === surface.getAttribute('decls'))
  const foliaDesc = mei.querySelector('foliaDesc')

  template.querySelector('facsimile').appendChild(surface.cloneNode(true))
  template.querySelector('layoutDesc').appendChild(layout.cloneNode(true))
  template.querySelector('physDesc').prepend(foliaDesc.cloneNode(true))

  // the elements describing page features (plateNum, annot) are referenced by the zones of the surface
  const physDesc = template.querySelector('physDesc')
  const addDesc = template.createElementNS('http://www.music-encoding.org/ns/mei', 'addDesc')
  const featureElements = [...mei.querySelectorAll('plateNum, annot')]
  surface.querySelectorAll('zone[type][data]').forEach(zone => {
    const element = featureElements.find(elem => elem.getAttribute('xml:id') === zone.getAttribute('data').substring(1))
    if (element) {
      (element.localName === 'annot' ? addDesc : physDesc).appendChild(element.cloneNode(true))
    }
  })
  if (addDesc.hasChildNodes()) {
    physDesc.appendChild(addDesc)
  }

  return template
}

export function initializePageIfNecessary (page, height) {
  const hasScoreDef = page.querySelector('score')
  if (hasScoreDef === null) {
    const scale = (100 / 80 * height).toFixed(1) + '%'

    const score = document.createElementNS('http://www.music-encoding.org/ns/mei', 'score')
    const scoreDef = document.createElementNS('http://www.music-encoding.org/ns/mei', 'scoreDef')
    const staffGrp = document.createElementNS('http://www.music-encoding.org/ns/mei', 'staffGrp')
    const staffDef = document.createElementNS('http://www.music-encoding.org/ns/mei', 'staffDef')
    score.append(document.createTextNode('\n    '))
    score.append(scoreDef)
    score.append(document.createTextNode('\n  '))
    scoreDef.append(document.createTextNode('\n      '))
    scoreDef.append(staffGrp)
    scoreDef.append(document.createTextNode('\n    '))
    staffGrp.append(document.createTextNode('\n        '))
    staffGrp.setAttribute('symbol', 'none')
    staffGrp.append(staffDef)
    staffGrp.append(document.createTextNode('\n      '))
    staffDef.setAttribute('xml:id', 'a' + uuid())
    staffDef.setAttribute('n', 1)
    staffDef.setAttribute('lines', 5)
    staffDef.setAttribute('scale', scale)
    page.prepend(score)
    page.prepend(document.createTextNode('\n  '))
  }

  const hasSecB = page.querySelector('secb')
  if (hasSecB === null) {
    const secb = document.createElementNS('http://www.music-encoding.org/ns/mei', 'secb')
    secb.setAttribute('xml:id', 's' + uuid())
    page.prepend(secb)
    page.prepend('\n  ')
  }

  const hasMdivB = page.querySelector('mdivb')
  if (hasMdivB === null) {
    const mdivb = document.createElementNS('http://www.music-encoding.org/ns/mei', 'mdivb')
    mdivb.setAttribute('xml:id', 'm' + uuid())
    page.prepend(mdivb)
    page.prepend('\n  ')
  }
}

export function generateSystemFromRect (uly, left, right) {
  const system = document.createElementNS('http://www.music-encoding.org/ns/mei', 'system')
  const measure = document.createElementNS('http://www.music-encoding.org/ns/mei', 'measure')
  const staff = document.createElementNS('http://www.music-encoding.org/ns/mei', 'staff')
  const layer = document.createElementNS('http://www.music-encoding.org/ns/mei', 'layer')

  /* <system system.leftmar="0" system.rightmar="0" uly="2711">
                        <measure x="290" x2="3323" n="1">
                                  <staff n="1" coord.y1="2416">
  */
  system.setAttribute('system.leftmar', 0)
  system.setAttribute('system.rightmar', 0)
  system.append(document.createTextNode('\n    '))
  system.append(measure)
  system.append(document.createTextNode('\n  '))
  measure.setAttribute('x', left)
  measure.setAttribute('x2', right)
  measure.setAttribute('n', 1)
  measure.append(document.createTextNode('\n      '))
  measure.append(staff)
  measure.append(document.createTextNode('\n    '))
  staff.setAttribute('n', 1)
  staff.setAttribute('coord.y1', uly)
  staff.append(document.createTextNode('\n        '))
  staff.append(layer)
  staff.append(document.createTextNode('\n      '))
  layer.setAttribute('n', 1)

  return system
}

export function insertSystem (page, system, followingSystem) {
  const where = (followingSystem === null || followingSystem === undefined) ? null : followingSystem.previousSibling
  page.insertBefore(document.createTextNode('\n  '), where)
  page.insertBefore(system, where)
  page.insertBefore(document.createTextNode('\n'), where)
}

/**
 * checks if SVG has grouped unassigned shapes already. Used during import.
 * @param  {[type]} svg               [description]
 * @return {[type]}     [description]
 */
export function verifyUnassignedGroupInSvg (svg) {
  // JPV: svg is XMLDocument now
  const children = [...svg.documentElement.children]

  const unassignedShapes = []
  children.forEach(elem => {
    if (elem.localName === 'path') {
      unassignedShapes.push(elem)
    }
  })

  const outSvg = svg.cloneNode(true)

  if (unassignedShapes.length === 0) {
    // console.log('INFO no shapes to move')
    return outSvg
  }

  const existingGroup = svg.querySelector('g[class="unassigned"]')

  let g

  if (existingGroup) {
    g = existingGroup
  } else {
    g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    g.setAttribute('class', 'unassigned')
  }

  unassignedShapes.forEach(path => {
    g.append(path)
  })

  outSvg.append(g)

  return outSvg
}

/**
 * converts rectangles between mm and px units
 * @param  {[type]} dom                     [description]
 * @param  {[type]} surfaceId               [description]
 * @param  {[type]} xywh                    [description]
 * @param  {[type]} dir                     [description]
 * @param  {[type]} getters                 access to the store's getters
 * @return {[type]}           [description]
 */
export function convertRectUnits (dom, surfaceId, xywh, dir, getters) {
  if (dir !== 'px2mm' && dir !== 'mm2px') {
    console.log('Failed to provide proper translation direction on ' + surfaceId + ' for dir "' + dir + '". Rect: ', xywh)
    return false
  }

  const surface = dom.querySelector('surface[*|id="' + surfaceId + '"]')
  const graphic = surface.querySelector('graphic[type="facsimile"]')

  const xywhParam = graphic.getAttribute('target').split('#xywh=')[1]

  if (!xywhParam) {
    console.error('Surface ' + surfaceId + ' has apparently no media fragment identifier for determining the size of the actual page in that scan. Unable to calculate a proper factor between pixel and mm dimensions.')
    return false
  }

  const pxOffsetX = parseFloat(xywhParam.split(',')[0])
  const pxOffsetY = parseFloat(xywhParam.split(',')[1])
  // const pageWidthPx = xywhParam.split(',')[2]
  // const pageHeightPx = xywhParam.split(',')[3]

  /* const folium = [...dom.querySelectorAll('foliaDesc *')].find(foliumLike => {
    if (foliumLike.getAttribute('outer.recto') === '#' + surfaceId) {
      return true
    }
    if (foliumLike.getAttribute('inner.verso') === '#' + surfaceId) {
      return true
    }
    if (foliumLike.getAttribute('inner.recto') === '#' + surfaceId) {
      return true
    }
    if (foliumLike.getAttribute('outer.verso') === '#' + surfaceId) {
      return true
    }
    if (foliumLike.getAttribute('recto') === '#' + surfaceId) {
      return true
    }
    if (foliumLike.getAttribute('verso') === '#' + surfaceId) {
      return true
    }
    return false
  })
  */

  // const pageWidthMm = folium.getAttribute('width')
  // const pageHeightMm = folium.getAttribute('height')

  // const scaleFactorHeight = pageHeightMm / pageHeightPx
  // const scaleFactorWidth = pageWidthMm / pageWidthPx

  const pageIndex = getters.currentPageZeroBased
  const path = getters.filepath
  const pages = getters.documentPagesForSidebars(path)
  const page = pages[pageIndex]

  if (!page) {
    return null
  }
  // console.log('page: ', page)
  const rects = getOsdRects(page)
  // console.log('rects: ', rects)

  const ratio = 1 / parseFloat(rects.ratio)

  /* // DEBUG
  console.log('pageHeightMm: ' + pageHeightMm)
  console.log('pageHeightPx: ' + pageHeightPx)
  console.log('pageWidthMm: ' + pageWidthMm)
  console.log('pageWidthPx: ' + pageWidthPx)
  console.log('pxOffsetX: ' + pxOffsetX)
  console.log('pxOffsetY: ' + pxOffsetY)
  console.log('scaleFactors width=' + scaleFactorWidth + ' | height=' + scaleFactorHeight)
  */

  if (dir === 'px2mm') {
    const rect = {}
    rect.x = parseFloat(((xywh.x - pxOffsetX) * ratio).toFixed(2))
    rect.y = parseFloat(((xywh.y - pxOffsetY) * ratio).toFixed(2))
    rect.w = parseFloat((xywh.w * ratio).toFixed(2))
    rect.h = parseFloat((xywh.h * ratio).toFixed(2))

    return rect
  } else {
    const rect = {}
    rect.x = Math.round((xywh.x / ratio) + pxOffsetX)
    rect.y = Math.round((xywh.y / ratio) + pxOffsetY)
    rect.w = Math.round(xywh.w / ratio)
    rect.h = Math.round(xywh.h / ratio)

    return rect
  }
}

/**
 * sorts the rastrum elements inside a given rastrumDesc
 * @param  {[type]} rastrumDesc               [description]
 * @return {[type]}             [description]
 */
export function sortRastrumsByVerticalPosition (rastrumDesc) {
  const rastrums = [...rastrumDesc.querySelectorAll('rastrum')]

  const sortFunc = (a, b) => {
    const aY = parseFloat(a.getAttribute('system.topmar'))
    const bY = parseFloat(b.getAttribute('system.topmar'))

    return aY - bY
  }

  const reordered = rastrums.sort(sortFunc)
  reordered.forEach(rastrum => rastrumDesc.append(rastrum))
}

/**
 * Translates draft elements to regular score elements.
 * Generates an array of MEI DOMs, each starting with <music>
 * @param  {[type]} meiDom               [description]
 * @return {[type]}        [description]
 */
export function draft2score (meiDom) {
  const arr = []
  meiDom.querySelectorAll('draft').forEach(draft => {
    console.warn('draft:', draft)
    const music = document.createElementNS('http://www.music-encoding.org/ns/mei', 'music')
    music.setAttribute('meiversion', MEIversion)
    const body = document.createElementNS('http://www.music-encoding.org/ns/mei', 'body')
    const mdiv = document.createElementNS('http://www.music-encoding.org/ns/mei', 'mdiv')
    const score = document.createElementNS('http://www.music-encoding.org/ns/mei', 'score')

    music.append(body)
    body.append(mdiv)
    mdiv.append(score)

    const childArr = [...draft.children]
    childArr.forEach(child => {
      score.append(child)
    })
    arr.push(music)
  })
  // console.log(arr)
  if (arr.length === 0) {
    console.warn('draft2score: try to add score elements ...')
    meiDom.querySelectorAll('score').forEach(score => {
      const music = document.createElementNS('http://www.music-encoding.org/ns/mei', 'music')
      music.setAttribute('meiversion', MEIversion)
      const body = document.createElementNS('http://www.music-encoding.org/ns/mei', 'body')
      const mdiv = document.createElementNS('http://www.music-encoding.org/ns/mei', 'mdiv')

      music.append(body)
      body.append(mdiv)
      mdiv.append(score.cloneNode(true))

      arr.push(music)
    })
  }
  if (arr.length === 0) {
    console.error('draft2score: no scores!')
  }
  return arr
}

/**
 * Translates diplomatic transcripts (draft elements) to page-based MEI.
 * @param {[type]} meiDom the MEI DOM of a diplomatic transcript to be converted to page-based MEI
 */
export function draft2page (meiDom) {
  return meiDom
}

/**
 * ATTENTION: This is superseded by prepareDtForRendering, as taken from Liquifier
 * @param {*} param0
 * @param {*} emptyPage
 * @param {*} osdRects
 * @param {*} currentPageInfo
 * @returns
 */
export async function getRenderableDiplomaticTranscript ({ wzDetails, dtDoc }, emptyPage, osdRects, currentPageInfo) {
  const requiredStaves = []

  if (!dtDoc) {
    console.log('no dtDoc')
    return null
  }

  /* console.warn('\n\n\n515----HELLO POLLY----')
  console.log(515, wzDetails)
  console.log(515, dtDoc)
  console.log(515, emptyPage)
  console.log(515, osdRects)
  console.log(515, currentPageInfo)
  console.warn('515-----done-----') */

  dtDoc.querySelectorAll('staffDef').forEach(staffDef => {
    requiredStaves.push(staffDef.getAttribute('label'))
  })

  const clonedPage = emptyPage.cloneNode(true)
  clonedPage.querySelectorAll('section > *').forEach(node => node.remove())
  clonedPage.querySelectorAll('surface > *').forEach(node => node.remove())
  // const clonedDt = dtDoc.cloneNode(true)

  const bbox = {}
  bbox.x = parseFloat(wzDetails.xywh.split(',')[0])
  bbox.y = parseFloat(wzDetails.xywh.split(',')[1])
  bbox.w = parseFloat(wzDetails.xywh.split(',')[2])
  bbox.h = parseFloat(wzDetails.xywh.split(',')[3])

  // const pagePixWidth = parseInt(currentPageInfo.width)
  // const pagePixHeight = parseInt(currentPageInfo.height)
  // const pageHeight = parseFloat(currentPageInfo.mmHeight)

  const margin = 10
  const pixMargin = osdRects.ratio * margin // 10mm margin

  const pixBox = {}
  pixBox.x = bbox.x - pixMargin
  pixBox.y = bbox.y - pixMargin
  pixBox.w = bbox.w + pixMargin * 3
  pixBox.h = bbox.h + pixMargin * 3

  const mmBox = {}
  mmBox.x = parseFloat((pixBox.x / osdRects.ratio + osdRects.image.x).toFixed(8))
  mmBox.y = parseFloat((pixBox.y / osdRects.ratio + osdRects.image.y).toFixed(8))
  mmBox.w = parseFloat((pixBox.w / osdRects.ratio + osdRects.image.x).toFixed(8))
  mmBox.h = parseFloat((pixBox.h / osdRects.ratio + osdRects.image.y).toFixed(8))

  // const factor = 9

  // const pageElem = clonedPage.querySelector('page')
  // pageElem.setAttribute('viewBox', pos1 + ' ' + pos2 + ' ' + pos3 + ' ' + pos4)

  const outSurface = clonedPage.querySelector('surface')
  const outStaffGrp = clonedPage.querySelector('staffGrp')
  const outSection = clonedPage.querySelector('section')

  // const defaultRastrumHeight = factor * 8 // 8vu = 72px

  // console.log('appendNewElement: ' + typeof appendNewElement)
  dtDoc.querySelectorAll('scoreDef staffDef').forEach(dtStaffDef => {
    /* const staffDef = */ outStaffGrp.appendChild(dtStaffDef.cloneNode(true))

    // TODO: add scaling
    /* const rastrumIDs = staffDef.getAttribute('decls').split(' ').map(ref => ref.split('#')[1])
    const rastrums = [...layout.querySelectorAll('rastrum')].filter(r => {
      return rastrumIDs.indexOf(r.getAttribute('xml:id')) !== -1
    })
    staffDef.setAttribute('scale', (100 / defaultRastrumHeight * parseFloat(rastrums[0].getAttribute('system.height')) * factor).toFixed(1) + '%')
    */
  })

  dtDoc.querySelectorAll('section > *').forEach(dtNode => {
    const node = outSection.appendChild(dtNode.cloneNode(true))
    const name = node.localName

    if (name === 'pb') {
      /* const pageZone = appendNewElement(outSurface, 'zone')
      pageZone.setAttribute('type', 'pb')
      pageZone.setAttribute('lrx', pos3)
      pageZone.setAttribute('lry', pos4)
      pageZone.setAttribute('ulx', 0)
      pageZone.setAttribute('uly', 0)
      node.setAttribute('facs', '#' + pageZone.getAttribute('xml:id')) */
      console.log('there should already be a pb in here: ', outSurface)
    } else if (name === 'sb') {
      // console.log('812', dtNode)
      /* const systemZone = appendNewElement(outSurface, 'zone')
      const rastrumIDs = node.getAttribute('corresp').split(' ').map(ref => ref.split('#')[1])
      const rastrums = [...layout.querySelectorAll('rastrum')].filter(r => {
        return rastrumIDs.indexOf(r.getAttribute('xml:id')) !== -1
      })
      let x = mmBox.w
      let y = mmBox.h
      let x2 = 0
      rastrums.forEach(rastrum => {
        const rx = parseFloat(rastrum.getAttribute('system.leftmar'))
        const ry = parseFloat(rastrum.getAttribute('system.topmar'))
        const rw = parseFloat(rastrum.getAttribute('width')) + rx
        x = Math.min(rx, x)
        y = Math.min(ry, y)
        x2 = Math.max(rw, x2)
      })

      systemZone.setAttribute('type', 'sb')
      systemZone.setAttribute('ulx', (x * factor).toFixed(1))
      systemZone.setAttribute('bw.lrx', (x2 * factor).toFixed(1))
      systemZone.setAttribute('bw.rastrumIDs', rastrumIDs.join(' '))
      systemZone.setAttribute('uly', (y * factor).toFixed(1)) // todo: how to determine sb/@uly properly? This is not the same as staff/@uly!!!!
      node.setAttribute('facs', '#' + systemZone.getAttribute('xml:id')) */
    } else if (name === 'measure') {
      /* const measureZone = appendNewElement(outSurface, 'zone')
      measureZone.setAttribute('type', 'measure')

      let measureX = mmBox.w * factor
      let measureX2 = 0
      node.querySelectorAll('*').forEach(child => {
        if (child.hasAttribute('x')) {
          const x = parseFloat(child.getAttribute('x')) * factor
          measureX = Math.min(measureX, x)
          measureX2 = Math.max(measureX2, x)
        }
        if (child.hasAttribute('x2')) {
          const x = parseFloat(child.getAttribute('x2')) * factor
          measureX2 = Math.max(measureX2, x)
        }

        const childName = child.localName
        const supportedElements = ['note', 'staff', 'accid']
        const ignoreElements = ['layer']

        if (supportedElements.indexOf(childName) !== -1) {
          const childZone = appendNewElement(outSurface, 'zone')
          childZone.setAttribute('type', childName)

          if (childName === 'note' || childName === 'accid') {
            childZone.setAttribute('ulx', (parseFloat(child.getAttribute('x')) * factor).toFixed(1))
          } else if (childName === 'staff') {
            const staffN = parseInt(child.getAttribute('n'))
            const getSbZone = (node) => {
              let sibling = node
              while (sibling) {
                if (sibling.hasAttribute('type') && sibling.getAttribute('type') === 'sb') { //sibling.matches('[type="sb"]')) {
                  return sibling // Found the matching sibling
                }
                sibling = sibling.previousElementSibling // Move to the next preceding sibling
              }
              return null
            }
            /* const getSbZone = (node) => {
                      console.log('examining sibling: ', node)
                      // Base case: if the node is null, return null
                      if (!node) {
                          console.warn('no more preceding siblings')
                          return null
                      }
                      const serializer = new dom.window.XMLSerializer()
                      const serializedString = serializer.serializeToString(node)
                      console.log(serializedString.substring(0, 130))
                      // Check if the current node matches the condition
                      try {
                          if (node.hasAttribute('type') && node.getAttribute('type') === 'sb') {
                              console.warn('found sb')
                              return node // Found the matching sibling
                          } else {
                              console.warn('no sb')
                          }
                      } catch(err) {
                          console.trace('error in getSbZone: ', err)
                          return false
                      }

                      // Recursive step: move to the previous sibling
                      return getSbZone(node.previousElementSibling)
                  } * /
            const sbZone = getSbZone(childZone)
            const rastrumID = sbZone.getAttribute('bw.rastrumIDs').split(' ')[staffN - 1]
            const rastrum = layout.querySelector('rastrum[xml\\:id="' + rastrumID + '"]')
            const staffY = parseFloat(rastrum.getAttribute('system.topmar')) * factor
            childZone.setAttribute('uly', staffY.toFixed(1))
            * /
          }

          child.setAttribute('facs', '#' + childZone.getAttribute('xml:id'))
        } else if (ignoreElements.indexOf(childName) === -1) {
          console.warn('Unsupported element in diplomatic transcription: ' + childName)
          // todo: autogenerate an issue for unsupported elements?! If so, leave a stack trace of the file in which they occur?
        }
      })

      /* TODO: make this work again
      const sbZone = measureZone.previousElementSibling
      const sbX = parseFloat(sbZone.getAttribute('ulx'))
      const sbX2 = parseFloat(sbZone.getAttribute('bw.lrx'))

      measureX = Math.max(measureX - 10 * factor, sbX) // give 1cm margin, if possible
      measureX2 = Math.min(measureX2 + 10 * factor, sbX2) // give 1cm margin, if possible

      measureZone.setAttribute('ulx', measureX.toFixed(1))
      measureZone.setAttribute('lrx', measureX2.toFixed(1))
      * /
      node.setAttribute('facs', '#' + measureZone.getAttribute('xml:id')) */
    }
    // outDom.querySelector('section').appendChild(node)
  })

  // console.log('846: diplomatic transcript for fragment', clonedPage)

  // temporaryVerovio3to4(clonedPage)

  return clonedPage
}

export const appendNewElement = (parent, name, ns = 'http://www.music-encoding.org/ns/mei') => {
  const elem = parent.appendChild(document.createElementNS(ns, name))
  if (ns === 'http://www.w3.org/2000/svg') {
    elem.setAttribute('id', 's' + uuid())
  } else {
    elem.setAttribute('xml:id', 'x' + uuid())
  }
  return elem
}

/**
 * adds a <zone> to a surface for the shapes of a page feature and links it with the element describing the feature:
 * the element points to the zone with @facs, the zone back with @data and to the shapes with @corresp.
 * @param {*} surface the <surface> of the current page
 * @param {*} container the element describing the feature (plateNum or annot)
 * @param {*} zoneData { type, shapeRef, geometry } where geometry is as in setPageFeatureZoneGeometry()
 * @returns the new zone
 */
export const addPageFeatureZone = (surface, container, { type, shapeRef, geometry }) => {
  const zone = appendNewElement(surface, 'zone')
  Object.entries({ type, corresp: shapeRef, data: '#' + container.getAttribute('xml:id') })
    .forEach(([att, value]) => zone.setAttribute(att, value))
  setPageFeatureZoneGeometry(zone, geometry)
  container.setAttribute('facs', '#' + zone.getAttribute('xml:id'))
  return zone
}

/**
 * (re)sets position and size of a page feature's zone: the pixel corners of the zone, a <graphic> with the
 * IIIF link to the image region, and a <figDesc> with the <dimensions> in mm, including the margins to the page's edges
 * @param {*} zone the <zone>
 * @param {*} geometry { region: [x, y, w, h] in image pixels, image: IIIF URL, mm: { width, height, leftMargin, topMargin } }
 */
export const setPageFeatureZoneGeometry = (zone, { region: [x, y, w, h], image, mm }) => {
  Object.entries({ ulx: x, uly: y, lrx: x + w, lry: y + h }).forEach(([att, value]) => zone.setAttribute(att, value))
  zone.querySelectorAll('graphic, figDesc').forEach(child => child.remove())
  appendNewElement(zone, 'graphic').setAttribute('target', image)
  const dimensions = appendNewElement(appendNewElement(zone, 'figDesc'), 'dimensions')
  dimensions.setAttribute('unit', 'mm')
  appendNewElement(dimensions, 'height').textContent = mm.height
  appendNewElement(dimensions, 'width').textContent = mm.width
  ;['leftMargin', 'topMargin'].forEach(form => {
    const dim = appendNewElement(dimensions, 'dim')
    dim.setAttribute('form', form)
    dim.setAttribute('unit', 'mm')
    dim.setAttribute('quantity', mm[form])
  })
}

/**
 * finds a page feature (plateNum or annot with a link to a zone) by ID, together with its zone
 * @param {*} doc the source document
 * @param {*} id the xml:id of the element
 * @returns { elem, zone } or null
 */
export const findPageFeature = (doc, id) => {
  const all = doc ? [...doc.getElementsByTagName('*')] : []
  const elem = id && all.find(elem => elem.getAttribute('xml:id') === id)
  if (!elem || !elem.hasAttribute('facs') || !['plateNum', 'annot'].includes(elem.localName)) {
    return null
  }
  const zone = all.find(zone => zone.localName === 'zone' && '#' + zone.getAttribute('xml:id') === elem.getAttribute('facs'))
  return zone ? { elem, zone } : null
}

/**
 * Converts a diplomatic transcription into a renderable MEI, tailored towards the Thulemeier library
 * @param {*} node
 * @returns
 */
export const prepareDtForRendering = ({ dtDom, sourceDom }) => {
  if (!dtDom || !sourceDom) {
    // console.warn('714: prepareDtForRendering: missing input')
    return null
  }

  // TODO: verify the inputs are proper XML documents
  const outDom = dtDom.cloneNode(true)

  try {
    const writingZoneGenDescId = dtDom.querySelector('source').getAttribute('target').split('#')[1]
    const writingZoneGenDesc = sourceDom.querySelector('genDesc[*|id="' + writingZoneGenDescId + '"]')
    const surfaceGenDesc = writingZoneGenDesc.parentNode
    const surface = sourceDom.querySelector('surface[*|id="' + surfaceGenDesc.getAttribute('corresp').substring(1) + '"]')
    // const writingZoneZone = surface.querySelectorAll('zone').values().find(z => writingZoneGenDesc.getAttribute('xml:id') === z.getAttribute('data').substring(1))

    const layout = sourceDom.querySelector('layout[*|id="' + surface.getAttribute('decls').substring(1) + '"]')
    const foliumLike = sourceDom.querySelectorAll('foliaDesc *').values().find(f => {
      const ref = '#' + surface.getAttribute('xml:id')
      return f.getAttribute('recto') === ref || f.getAttribute('verso') === ref || f.getAttribute('outer.recto') === ref || f.getAttribute('inner.verso') === ref || f.getAttribute('inner.recto') === ref || f.getAttribute('outer.verso') === ref
    })
    if (!foliumLike) {
      console.error(`969: no folium found for surface ${surface.getAttribute('xml:id')}`)
      return null
    }

    const facsimile = appendNewElement(outDom.querySelector('music'), 'facsimile', 'http://www.music-encoding.org/ns/mei')
    facsimile.appendChild(surface.cloneNode(true))

    const manifestationList = appendNewElement(outDom.querySelector('meiHead'), 'manifestationList', 'http://www.music-encoding.org/ns/mei')
    const manifestation = appendNewElement(manifestationList, 'manifestation', 'http://www.music-encoding.org/ns/mei')
    const physDesc = appendNewElement(manifestation, 'physDesc', 'http://www.music-encoding.org/ns/mei')
    const foliaDesc = appendNewElement(physDesc, 'foliaDesc', 'http://www.music-encoding.org/ns/mei')
    foliaDesc.appendChild(foliumLike.cloneNode(true))

    const layoutDesc = appendNewElement(physDesc, 'layoutDesc', 'http://www.music-encoding.org/ns/mei')
    layoutDesc.appendChild(layout.cloneNode(true))

    const docGenDesc = appendNewElement(outDom.querySelector('music'), 'genDesc', 'http://www.music-encoding.org/ns/mei')
    docGenDesc.setAttribute('class', '#geneticOrder_documentLevel')
    docGenDesc.setAttribute('ordered', 'false')

    const emptySurfaceGenDesc = appendNewElement(docGenDesc, 'genDesc', 'http://www.music-encoding.org/ns/mei')
    emptySurfaceGenDesc.setAttribute('class', '#geneticOrder_pageLevel')
    emptySurfaceGenDesc.setAttribute('ordered', 'false')
    emptySurfaceGenDesc.setAttribute('corresp', '#' + surface.getAttribute('xml:id'))
    docGenDesc.appendChild(emptySurfaceGenDesc)
    emptySurfaceGenDesc.appendChild(writingZoneGenDesc.cloneNode(true))

    const sourceId = outDom.querySelector('source').getAttribute('xml:id')
    const draft = outDom.querySelector('draft')
    draft.setAttribute('decls', '#' + sourceId)
  } catch (err) {
    // console.error('714: Error in prepareDtForRendering: ' + err, err)
  }
  // console.log('714 outDom: ', outDom)
  return outDom
}

/**
 * adds indicators for system begins to the MEI, using dir elements
 * @param {*} meiDom
 */
export const addSbIndicators = (meiDom) => {
  const sbs = meiDom.querySelectorAll('sb')

  const getMeasure = (node) => {
    let sibling = node.nextElementSibling
    while (sibling) {
      if (sibling.localName === 'measure') {
        return sibling
      }
      sibling = sibling.nextElementSibling
    }
    return null
  }

  sbs.forEach((sb, i) => {
    if (i > 0) {
      const measure = getMeasure(sb)
      if (measure) {
        const dir = document.createElementNS('http://www.music-encoding.org/ns/mei', 'dir')
        const pb = sb.previousElementSibling.localName === 'pb'
        dir.innerHTML = pb ? '⫪' : '⊤'
        dir.setAttribute('staff', 1)
        dir.setAttribute('tstamp', 0)
        dir.setAttribute('place', 'above')
        const classes = pb ? 'pb sb unselectable' : 'sb unselectable'
        dir.setAttribute('type', classes)
        dir.setAttribute('xml:id', 'dir_' + sb.getAttribute('xml:id'))
        measure.append(dir)
      }
    }
  })

  return meiDom
}

/* export const appendNewElement = (parent, name, ns = 'http://www.music-encoding.org/ns/mei') => {
  const elem = parent.appendChild(document.createElementNS(ns, name))
  if (ns === 'http://www.w3.org/2000/svg') {
    elem.setAttribute('id', 's' + uuid())
  } else {
    elem.setAttribute('xml:id', 'x' + uuid())
  }
  return elem
} */

/*
function convertDiploTransEvent (event) {
  const name = event.localName

  if (name === 'note') {
    getRenderableDiplomaticNote(event)
  }

  return event
}
*/
/**
 * converts a diplomatic note to something renderable
 * @param {*} note the diplomatic note to be translated
 */
/*
function getRenderableDiplomaticNote (note) {
  const headshape = note.getAttribute('head.shape')
  let dur = 4
  if (headshape === 'whole') {
    dur = 1
  } else if (headshape === 'half') {
    dur = 2
  }

  // TODO DIPLOTRANS: Wie mit kürzeren Notenwerten umgehen? überhaupt wichtig?
  note.setAttribute('dur', dur)
}
*/
