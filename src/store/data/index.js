// import { dom2base64, str2base64 } from '@/tools/github'
import { getXUUID, uuid } from '@/tools/uuid.js'
import OpenSeadragon from 'openseadragon'
// import { rotatePoint, getOuterBoundingRect } from '@/tools/trigonometry.js'
import { getOsdRects } from '@/tools/facsimileHelpers.js'
import { convertRectUnits, sortRastrumsByVerticalPosition, initializeDiploTrans, getEmptyPage, generateDiplomaticElement, generateStandaloneDiplomaticElement, standaloneDtTypes, prepareDtForRendering, appendNewElement, addPageFeatureZone, setPageFeatureZoneGeometry, findPageFeature } from '@/tools/mei.js'
import { render } from 'thulemeier'
import { rotatePoint } from '@/tools/trigonometry'
import { prepareAtDomForRendering } from '@/tools/annotatedTranscripts.js'
import { createAnnotationDom, plistTargets, relativePath } from '@/tools/annotations.js'
// import { getRectFromFragment } from '@/tools/trigonometry.js'
// import { Base64 } from 'js-base64'

/**
 * A Parser for reading in the XML Document
 * @type {DOMParser}
 */
const parser = new DOMParser()

/**
 * An XML Serializer for converting back to string
 * @type {XMLSerializer}
 */
const serializer = new XMLSerializer()

/**
 * calculates the geometry of a page feature's zone from its (rendered) shapes
 * @param {string[]} shapeIds IDs of the SVG shapes
 * @param {*} page details of the current page
 * @param {*} rects the osdRects of the current page, giving pixels per mm and the position of the image on the page
 * @returns geometry as expected by setPageFeatureZoneGeometry(), or null if no shape is rendered
 */
const pageFeatureGeometry = (shapeIds, page, rects) => {
  // SVG coordinates are image pixels, so the bbox of the shapes directly gives the IIIF region
  const boxes = shapeIds.map(id => document.querySelector('path[id="' + id + '"]')?.getBBox()).filter(Boolean)
  if (boxes.length === 0) {
    return null
  }
  const x = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.x))))
  const y = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.y))))
  const w = Math.min(Math.ceil(Math.max(...boxes.map(b => b.x + b.width))), page.width) - x
  const h = Math.min(Math.ceil(Math.max(...boxes.map(b => b.y + b.height))), page.height) - y
  const region = [x, y, w, h]
  const mm = v => parseFloat(v.toFixed(1))
  return {
    region,
    image: page.uri.split('#')[0].replace(/\/$/, '') + '/' + region.join(',') + '/full/0/default.jpg',
    mm: {
      width: mm(w / rects.ratio),
      height: mm(h / rects.ratio),
      leftMargin: mm(x / rects.ratio + rects.image.x),
      topMargin: mm(y / rects.ratio + rects.image.y)
    }
  }
}

/**
 * moves a shape to another group of an SVG (e.g. 'unassigned' or 'pageFeatures'), creating the group if necessary
 * @param {*} svgDom the SVG document
 * @param {string} shapeId ID of the shape
 * @param {string} groupClass class of the target group
 */
const moveShapeToGroup = (svgDom, shapeId, groupClass) => {
  const svgShape = svgDom.querySelector('path[id="' + shapeId + '"]')
  if (!svgShape) {
    console.warn('moveShapeToGroup: shape ' + shapeId + ' not found on the current page!')
    return
  }
  let group = svgDom.querySelector('g.' + groupClass)
  if (!group) {
    group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    group.setAttribute('class', groupClass)
    svgDom.querySelector('svg').append(group)
  }
  group.append(svgShape)
}

/**
 * @namespace store.data
 */
const dataModule = {
  /**
   * @namespace store.data.state
   * @property {Object} documents               a hashmap with all loaded XML documents. Hash is the path within the repo
   * @property {[type]} documentNamePathMapping An array with objects mapping document names and paths
   */
  state: {
    documents: {},
    documentNamePathMapping: [],
    temporaryXMLCode: '',
    isWellformed: true
  },

  /**
   * @namespace store.data.mutations
   */
  mutations: {
    /**
     * load document into data store (Mutation)
     * @memberof store.data.mutations
     * @param {[type]} state  The vuex state
     * @param {[type]} path   The path of the document in the repo
     * @param {[type]} dom    The DOM of the document
     */
    LOAD_DOCUMENT_INTO_STORE (state, { path, dom }) {
      if (!dom.documentElement) {
        console.warn('load:', path, dom, new Error())
      }
      state.documents[path] = dom // = { ...state.documents, [path]: dom } // reactivity ?
    },

    /**
     * sets a mapping between document name and full git path
     * @memberof store.data.mutations
     * @param {[type]} state  the vuew state
     * @param {[type]} arr    the array containing the mapping
     */
    SET_DOCUMENTNAME_PATH_MAPPING (state, arr) {
      state.documentNamePathMapping = arr
      // console.log(state.documentNamePathMapping)
    },

    ADD_REFERENCE_TO_SVG_FILE_FOR_SURFACE (state, { path, modifiedDom }) {
      state.documents[path] = modifiedDom
    },

    /**
     * sets whether the current XML code is wellformed
     * @param {*} state
     * @param {*} bool
     */
    SET_IS_WELLFORMED (state, bool) {
      state.isWellformed = bool
    },

    /**
     * sets the temporary (invalid) XML code
     * @param {*} state
     * @param {*} string
     */
    SET_TEMPORARY_XML_CODE (state, string) {
      state.temporaryXMLCode = string
    }
  },

  /**
   * @namespace store.data.actions
   */
  actions: {
    /**
     * load document into data store (Action)
     * @memberof store.data.actions
     * @param  {[type]} commit               The vuex commit function
     * @param  {[type]} path                 The path of the document in the repo
     * @param  {[type]} name                 The name of the document in the repo
     * @param  {[type]} dom                  The DOM of the document
     */
    loadDocumentIntoStore ({ commit, state }, { path, name, dom }) {
      // console.log(9272, 'loadDocumentIntoStore', path, name, dom)
      commit('LOAD_DOCUMENT_INTO_STORE', { path, dom })
      if (name && path) {
        commit('SET_DOCUMENTNAME_PATH_MAPPING', { ...state.documentNamePathMapping, [name]: path, [path]: name })
      }
    },

    addSvgFileForSurface ({ commit, state, dispatch, getters }, { surfaceId, svgText }) {
      let oldDom = null
      let path = null

      Object.entries(state.documents).forEach(doc => {
        const sf = doc[1].querySelector('surface[*|id="' + surfaceId + '"]')
        if (sf !== null) {
          oldDom = doc[1]
          path = doc[0]
        }
      })

      if (oldDom === null) {
        console.error('Unable to find XML document containing surfaceId #' + surfaceId)
        return false
      }

      const modifiedDom = oldDom.cloneNode(true)
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')

      const allSurfaces = [...modifiedDom.querySelectorAll('surface')]
      const surfaceIndex = allSurfaces.indexOf(surface) + 1
      const paddedSurfaceIndex = String(surfaceIndex).padStart(3, '0')

      const graphic = modifiedDom.createElementNS('http://www.music-encoding.org/ns/mei', 'graphic')
      graphic.setAttribute('xml:id', 'g' + uuid())
      graphic.setAttribute('type', 'shapes')

      const docName = getters.documentNameByPath(path)
      const svgFileName = docName + '_p' + paddedSurfaceIndex + '.svg'
      const svgRelativePath = './svg/' + svgFileName
      const meiFileName = path.split('/').pop()
      const svgFullPath = path.replace(meiFileName, 'svg/' + svgFileName)

      graphic.setAttribute('target', svgRelativePath)
      surface.appendChild(graphic)

      // TODO: Check dimensions of svgDom -> JK
      const svgDom = parser.parseFromString(svgText, 'application/xml')

      const svgWidth = svgDom.querySelector('svg')?.hasAttribute('width') ? parseInt(svgDom.querySelector('svg').getAttribute('width')) : null
      const svgHeight = svgDom.querySelector('svg')?.hasAttribute('height') ? parseInt(svgDom.querySelector('svg').getAttribute('height')) : null

      const pixelWidth = parseInt(surface.querySelector('graphic[type="facsimile"]').getAttribute('width'))
      const pixelHeight = parseInt(surface.querySelector('graphic[type="facsimile"]').getAttribute('height'))

      if (!svgDom.querySelector('g.unassigned')) {
        const unassignedG = document.createElementNS('http://www.w3.org/2000/svg', 'g')
        unassignedG.classList.add('unassigned')
        svgDom.querySelectorAll('path').forEach(shape => unassignedG.append(shape))
        svgDom.querySelector('svg').append(unassignedG)
      }

      if (svgWidth === pixelWidth && svgHeight === pixelHeight) {
        // JPV: store XMLDocument, because we need to use querySelector() on doc later
        dispatch('loadDocumentIntoStore', { path: svgFullPath, dom: svgDom })
        dispatch('loadDocumentIntoStore', { path, dom: modifiedDom })

        // create array with files to commit
        /* const files = []
        files.push({ path, content: dom2base64(modifiedDom) })
        files.push({ path: svgFullPath, content: str2base64(svgText) }) */

        const param = surfaceIndex
        const baseMessage = 'added SVG for ' + docName + ', p.'
        // TODO collect xmlIDs for changed elements?
        dispatch('logChange', { path, baseMessage, param, xmlIDs: [surfaceId], isNewDocument: false })
        dispatch('logChange', { path: svgFullPath, baseMessage, param, xmlIDs: [], isNewDocument: true })
      } else {
        alert('[ERROR] SVG Dimensions for ' + svgFullPath + ' incorrect: \n\n   pixelWidth: ' + pixelWidth + '\n     svgWidth: ' + svgWidth + '\n  pixelHeight: ' + pixelHeight + '\n    svgHeight: ' + svgHeight + '\n\n Loading SVG file aborted.')
      }
    },

    /**
     * creates a new writingZone on the current page
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @return {[type]}          [description]
     */
    createNewWritingZone ({ commit, getters, dispatch }) {
      if (!getters.documentWithCurrentPage || !getters.svgForCurrentPage) {
        return null
      }

      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      const modifiedSvgDom = getters.svgForCurrentPage.cloneNode(true)

      const svgId = modifiedSvgDom.querySelector('svg').getAttribute('id')

      const surfaceId = getters.currentPageId

      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const genDescPage = modifiedDom.querySelector('genDesc[corresp="#' + surfaceId + '"]')
      const genDescPageId = genDescPage.getAttribute('xml:id')

      const svgLink = surface.querySelector('graphic[type="shapes"]').getAttribute('target')

      const genDescWzId = 'g' + uuid()
      const genDescWlId = 'g' + uuid()
      const zoneId = 'z' + uuid()
      const gWzId = 'z' + uuid()
      const gWlId = 'l' + uuid()

      const existingWzCount = genDescPage.querySelectorAll('genDesc[class~="#geneticOrder_writingZoneLevel"]').length
      const genDescWzLabel = existingWzCount + 1

      const genDescWz = document.createElementNS('http://www.music-encoding.org/ns/mei', 'genDesc')
      genDescWz.setAttribute('xml:id', genDescWzId)
      genDescWz.setAttribute('class', '#geneticOrder_writingZoneLevel')
      genDescWz.setAttribute('corresp', svgLink + '#' + gWzId)
      genDescWz.setAttribute('label', genDescWzLabel)

      const genStateWl = document.createElementNS('http://www.music-encoding.org/ns/mei', 'genState')
      genStateWl.setAttribute('xml:id', genDescWlId)
      genStateWl.setAttribute('class', '#geneticOrder_writingLayerLevel #geneticOrder_finalState')
      genStateWl.setAttribute('corresp', svgLink + '#' + gWlId)
      genStateWl.setAttribute('label', '#final')

      genDescWz.appendChild(genStateWl)
      genDescPage.appendChild(genDescWz)

      const zone = document.createElementNS('http://www.music-encoding.org/ns/mei', 'zone')
      zone.setAttribute('xml:id', zoneId)
      zone.setAttribute('data', '#' + genDescWzId)
      zone.setAttribute('ulx', 0)
      zone.setAttribute('uly', 0)
      zone.setAttribute('lrx', 0)
      zone.setAttribute('lry', 0)

      surface.appendChild(zone)

      const gWz = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      gWz.setAttribute('id', gWzId)
      gWz.setAttribute('class', 'writingZone')

      const gWl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      gWl.setAttribute('id', gWlId)
      gWl.setAttribute('class', 'writingLayer')

      gWz.appendChild(gWl)
      modifiedSvgDom.documentElement.appendChild(gWz)

      const docPath = getters.currentDocPath
      const docName = getters.documentNameByPath(docPath)
      const svgPath = getters.currentSvgPath

      dispatch('loadDocumentIntoStore', { path: svgPath, dom: modifiedSvgDom })
      dispatch('loadDocumentIntoStore', { path: docPath, dom: modifiedDom })

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'changed writingZones for ' + docName + ', p.'
      dispatch('logChange', { path: docPath, baseMessage, param, xmlIDs: [surfaceId, genDescPageId], isNewDocument: false })
      dispatch('logChange', { path: svgPath, baseMessage, param, xmlIDs: [svgId], isNewDocument: false })

      dispatch('setActiveWritingZone', genDescWzId)
      dispatch('setActiveWritingLayer', genDescWlId)
    },

    /**
     * creates a new writingLayer in the currently active writingZone
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @return {[type]}          [description]
     */
    createNewWritingLayer ({ commit, getters, dispatch }) {
      if (!getters.documentWithCurrentPage || !getters.svgForCurrentPage) {
        return null
      }

      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      const modifiedSvgDom = getters.svgForCurrentPage.cloneNode(true)

      const svgId = modifiedSvgDom.querySelector('svg').getAttribute('id')

      const surfaceId = getters.currentPageId

      const activeWzGenDescId = getters.activeWritingZone

      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      // const genDescWz = getters.genDescForCurrentWritingZone

      const genDescWz = [...modifiedDom.querySelectorAll('genDesc[class~="#geneticOrder_writingZoneLevel"]')].find(wz => wz.getAttribute('xml:id') === activeWzGenDescId)
      const genDescPageId = genDescWz.closest('genDesc[class~="#geneticOrder_pageLevel"]').getAttribute('xml:id')

      const svgLink = surface.querySelector('graphic[type="shapes"]').getAttribute('target')

      const genDescWlId = 'g' + uuid()
      const gWlId = 'l' + uuid()

      const existingWlCount = genDescWz.querySelectorAll('genDesc[class~="#geneticOrder_writingLayerLevel"]').length
      const genDescWlLabel = existingWlCount + 1

      const genStateWl = document.createElementNS('http://www.music-encoding.org/ns/mei', 'genState')
      genStateWl.setAttribute('xml:id', genDescWlId)
      genStateWl.setAttribute('class', '#geneticOrder_writingLayerLevel')
      genStateWl.setAttribute('corresp', svgLink + '#' + gWlId)
      genStateWl.setAttribute('label', genDescWlLabel)

      genDescWz.appendChild(genStateWl)

      const gWzId = genDescWz.getAttribute('corresp').split('#')[1]

      const gWz = modifiedSvgDom.querySelector('#' + gWzId)

      const gWl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      gWl.setAttribute('id', gWlId)
      gWl.setAttribute('class', 'writingLayer')

      gWz.appendChild(gWl)

      const docPath = getters.currentDocPath
      const docName = getters.documentNameByPath(docPath)
      const svgPath = getters.currentSvgPath

      dispatch('loadDocumentIntoStore', { path: svgPath, dom: modifiedSvgDom })
      dispatch('loadDocumentIntoStore', { path: docPath, dom: modifiedDom })

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'changed writingZones for ' + docName + ', p.'
      dispatch('logChange', { path: docPath, baseMessage, param, xmlIDs: [surfaceId, genDescPageId], isNewDocument: false })
      dispatch('logChange', { path: svgPath, baseMessage, param, xmlIDs: [svgId], isNewDocument: false })

      dispatch('setActiveWritingLayer', genDescWlId)
    },

    /**
     * called when a shape is supposed to be moved to the current writingZone
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @param  {[type]} shapeId                [description]
     * @return {[type]}          [description]
     */
    moveShapeToCurrentWritingZone ({ commit, getters, dispatch }, shapeId) {
      if (!shapeId) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      const modifiedSvgDom = getters.svgForCurrentPage.cloneNode(true)

      if (!modifiedDom || !modifiedSvgDom) {
        return null
      }

      // console.log('get svg id', modifiedSvgDom.getAttribute('id'))
      const svgId = modifiedSvgDom.querySelector('svg')?.getAttribute('id')
      if (typeof svgId !== 'string') {
        // console.warn('no svgId')
      }

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const writingLayerGenDesc = getters.genDescForCurrentWritingLayer
      if (!writingLayerGenDesc) {
        return null
      }

      const corresp = writingLayerGenDesc.getAttribute('corresp')
      const writingLayerSvgGroupId = corresp.split('#')[1]

      const writingLayerSvgGroup = modifiedSvgDom.querySelector('#' + writingLayerSvgGroupId)

      const shape = modifiedSvgDom.querySelector('#' + shapeId)
      writingLayerSvgGroup.append(shape)

      // the following is necessary to get proper bboxes
      const renderedLayerSvgGroup = document.querySelector('#' + writingLayerSvgGroupId)
      const renderedShape = document.querySelector('#' + shapeId)
      renderedLayerSvgGroup.append(renderedShape)

      const pageGenDesc = getters.genDescForCurrentPage
      const genDescPageId = pageGenDesc.getAttribute('xml:id')
      const wzGenDescArr = pageGenDesc.querySelectorAll('genDesc[class~="#geneticOrder_writingZoneLevel"]')

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')

      const renderedWritingZones = document.querySelectorAll('svg .writingZone')
      renderedWritingZones.forEach(svgWz => {
        const bbox = svgWz.getBBox()
        // console.log('shapeCount:' + svgWz.querySelectorAll('path').length)
        const wzGenDesc = [...wzGenDescArr].find(wz => wz.getAttribute('corresp').split('#')[1] === svgWz.getAttribute('id'))
        const zone = surface.querySelector('zone[data="#' + wzGenDesc.getAttribute('xml:id') + '"]')
        zone.setAttribute('ulx', Math.round(bbox.x))
        zone.setAttribute('uly', Math.round(bbox.y))
        zone.setAttribute('lrx', Math.round(bbox.x + bbox.width))
        zone.setAttribute('lry', Math.round(bbox.y + bbox.height))
      })

      const svgPath = getters.currentSvgPath
      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'changed writingZones for ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('loadDocumentIntoStore', { path: svgPath, dom: modifiedSvgDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [surfaceId, genDescPageId], isNewDocument: false })
      dispatch('logChange', { path: svgPath, baseMessage, param, xmlIDs: [svgId], isNewDocument: false })
    },

    /**
     * deletes a writing zone and moves all its shapes to the unassigned group
     * @param  {[type]} commit                    [description]
     * @param  {[type]} getters                   [description]
     * @param  {[type]} dispatch                  [description]
     * @param  {[type]} genDescWzId               [description]
     * @return {[type]}             [description]
     */
    deleteWritingZone ({ commit, getters, dispatch }, genDescWzId) {
      if (!genDescWzId) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      const modifiedSvgDom = getters.svgForCurrentPage.cloneNode(true)

      if (!modifiedDom || !modifiedSvgDom) {
        return null
      }

      const svgId = modifiedSvgDom.querySelector('svg').getAttribute('id')

      const genDescWz = modifiedDom.querySelector('genDesc[*|id="' + genDescWzId + '"]')
      const svgGroupWz = modifiedSvgDom.querySelector('#' + genDescWz.getAttribute('corresp').split('#')[1])
      const svgUnassignedGroup = modifiedSvgDom.querySelector('g.unassigned')

      svgGroupWz.querySelectorAll('path').forEach(shape => svgUnassignedGroup.append(shape))

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const zone = surface.querySelector('zone[data="#' + genDescWz.getAttribute('xml:id') + '"]')

      const pageGenDesc = getters.genDescForCurrentPage
      const genDescPageId = pageGenDesc.getAttribute('xml:id')

      zone.remove()
      genDescWz.remove()
      svgGroupWz.remove()

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const svgPath = getters.currentSvgPath
      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'deleted writingZone on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('loadDocumentIntoStore', { path: svgPath, dom: modifiedSvgDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [surfaceId, genDescPageId], isNewDocument: false })
      dispatch('logChange', { path: svgPath, baseMessage, param, xmlIDs: [svgId], isNewDocument: false })
    },

    /**
     * deletes a writing layer and moves all its shapes to the unassigned group
     * @param  {[type]} commit                    [description]
     * @param  {[type]} getters                   [description]
     * @param  {[type]} dispatch                  [description]
     * @param  {[type]} genDescWzId               [description]
     * @return {[type]}             [description]
     */
    deleteWritingLayer ({ commit, getters, dispatch }, genDescWlId) {
      if (!genDescWlId) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      const modifiedSvgDom = getters.svgForCurrentPage.cloneNode(true)

      if (!modifiedDom || !modifiedSvgDom) {
        return null
      }

      const svgId = modifiedSvgDom.querySelector('svg').getAttribute('id')

      const genDescWl = [...modifiedDom.querySelectorAll('genState')].find(genState => genState.getAttribute('xml:id') === genDescWlId)
      const genDescWz = genDescWl.closest('genDesc[class~="#geneticOrder_writingZoneLevel"]')
      const svgGroupWl = modifiedSvgDom.querySelector('#' + genDescWl.getAttribute('corresp').split('#')[1])
      const svgUnassignedGroup = modifiedSvgDom.querySelector('g.unassigned')

      svgGroupWl.querySelectorAll('path').forEach(shape => svgUnassignedGroup.append(shape))

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const zone = surface.querySelector('zone[data="#' + genDescWz.getAttribute('xml:id') + '"]')

      const pageGenDesc = getters.genDescForCurrentPage
      const genDescPageId = pageGenDesc.getAttribute('xml:id')

      // this needs to happen with the rendered svg, or it won't get positions!
      const renderedWritingLayer = document.querySelector('#' + genDescWl.getAttribute('corresp').split('#')[1])
      const renderedWritingZone = renderedWritingLayer.closest('g.writingZone')
      renderedWritingLayer.remove()

      const bbox = renderedWritingZone.getBBox()
      zone.setAttribute('ulx', Math.round(bbox.x))
      zone.setAttribute('uly', Math.round(bbox.y))
      zone.setAttribute('lrx', Math.round(bbox.x + bbox.width))
      zone.setAttribute('lry', Math.round(bbox.y + bbox.height))

      genDescWl.remove()
      svgGroupWl.remove()

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const svgPath = getters.currentSvgPath
      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'deleted writingLayer on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('loadDocumentIntoStore', { path: svgPath, dom: modifiedSvgDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [surfaceId, genDescPageId], isNewDocument: false })
      dispatch('logChange', { path: svgPath, baseMessage, param, xmlIDs: [svgId], isNewDocument: false })
    },

    /**
     * moves the active writing layer to the last position in the current writing zone
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @param  {[type]} shapeId                [description]
     */
    setActiveWritingLayerAsLastInZone ({ commit, getters, dispatch }) {
      const activeLayerId = getters.activeWritingLayer

      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      const modifiedSvgDom = getters.svgForCurrentPage.cloneNode(true)

      if (!modifiedDom || !modifiedSvgDom || !activeLayerId) {
        return null
      }

      const genState = modifiedDom.querySelector('genState[*|id="' + activeLayerId + '"]')
      const genDescWz = genState.closest('genDesc[class~="#geneticOrder_writingZoneLevel"]')
      genDescWz.append(genState)

      const svgGroup = modifiedSvgDom.querySelector('#' + genState.getAttribute('corresp').split('#')[1])
      const svgWritingZone = svgGroup.closest('g.writingZone')
      svgWritingZone.append(svgGroup)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const svgPath = getters.currentSvgPath
      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'changed order of writingLayers for ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('loadDocumentIntoStore', { path: svgPath, dom: modifiedSvgDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [genDescWz.getAttribute('xml:id')], isNewDocument: false })
      dispatch('logChange', { path: svgPath, baseMessage, param, xmlIDs: [svgWritingZone.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * called by OSD when clicking on an svg path element
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @param  {[type]} shapeId                [description]
     * @return {[type]}          [description]
     */
    clickedSvgShape ({ commit, getters, dispatch }, shapeId) {
      if (getters.explorerTab === 'zones') {
        dispatch('moveShapeToCurrentWritingZone', shapeId)
      } else if (getters.explorerTab === 'diplo') {
        dispatch('diploTransToggle', { type: 'shape', id: shapeId })
      }
    },

    /**
     * called when clicking on an element rendered by Verovio
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @param  {[XMLDocument]} meiDom          [description] TODO: we can fetch it with the path!
     * @param  {[string]} path                 [description]
     * @param  {[string]} id                   [description]
     * @param  {[string]} name                 [description]
     * @param  {[string]} purpose              [description]
     * @param  {[function]} callback           [description]
     */
    clickedVerovio ({ commit, getters, dispatch }, { meiDom, path, dtPath, id, name, measure, staff, purpose, callback, context, ...opts }) {
      if (!meiDom) return
      switch (purpose) {
        case 'proofreading':
          // dispatch('suppliedToggle', { meiDom, path, id, name, measure, callback })
          break
        case 'transcribing':
          if (getters.explorerTab === 'diplo') {
            dispatch('diploTransToggle', { type: 'annotTrans', id, name, measure, staff, path, dtPath, opts, context })
          }
          break
        default:
          // console.warn('clickedVerovio: unknown purpose', purpose)
          // dispatch('moveShapeToCurrentWritingZone', shapeId)
      }
    },

    /**
     * toggle supplied status of MEI element
     * @param  {[type]} dispatch               [description]
     * @param  {[XMLDocument]} meiDom          [description]
     * @param  {[string]} path                 [description]
     * @param  {[string]} id                   [description]
     * @param  {[string]} id                   [description]
     * @param  {[string]} purpose              [description]
     * @param  {[function]} callback           [description]
     */
    suppliedToggle ({ dispatch }, { meiDom, path, id, name, callback }) {
      const target = meiDom?.querySelector(`*[*|id="${id}"]`)
      const baseMessage = 'toggle supplied'
      let param
      // console.log('toggle supplied', id, name, target)
      if (!target) {
        // console.warn('element not found!', id)
        return
      }
      if (target.getAttribute('type') === 'supplied') {
        target.setAttribute('type', null)
      } else {
        target.setAttribute('type', 'supplied')
      }
      // console.log(target, callback)
      // console.log(path, id)
      // loadDocumentIntoStore ...
      dispatch('loadDocumentIntoStore', { path, dom: meiDom })
      // logChange ...
      dispatch('logChange', { path, baseMessage, param, xmlIDs: [id], isNewDocument: false })
      if (typeof callback === 'function') callback()
    },

    /**
     * sets the fragment identifier for pages, describing the actual page size within an image
     * @param  {[type]} commit                 [description]
     * @param  {[type]} getters                [description]
     * @param  {[type]} dispatch               [description]
     * @param  {[type]} xywh                   [description]
     * @return {[type]}          [description]
     */
    identifyPageFragment ({ commit, getters, dispatch }, xywh) {
      if (!xywh || !xywh.x || !xywh.y || !xywh.w || !xywh.h) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const graphic = surface.querySelector('graphic[type="facsimile"]')
      const graphicId = graphic.getAttribute('xml:id')

      const existingTarget = graphic.getAttribute('target')
      const basePath = existingTarget.split('#xywh')[0]
      const fragment = '#xywh=' + xywh.x + ',' + xywh.y + ',' + xywh.w + ',' + xywh.h

      graphic.setAttribute('target', basePath + fragment)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'determine actual page dimensions within scan of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [graphicId], isNewDocument: false })
    },

    /**
     * set the rotation for the current page
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} rotation  [description]
     */
    setPageRotation ({ commit, getters, dispatch }, rotation) {
      if (!rotation && rotation !== 0) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage?.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const graphic = surface.querySelector('graphic[type="facsimile"]')
      const graphicId = graphic.getAttribute('xml:id')

      const existingTarget = graphic.getAttribute('target')
      const basePath = existingTarget.split('#xywh')[0]

      const rotate = '&rotate=' + rotation

      let fragment = existingTarget.split('#xywh')[1]
      if (fragment !== undefined) {
        fragment = '#xywh' + fragment.split('&rotate=')[0]
      } else {
        const pageDim = getters.currentPageDimensions
        fragment = '#xywh=0,0,' + pageDim.width + ',' + pageDim.height
      }

      graphic.setAttribute('target', basePath + fragment + rotate)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set page rotation for scan of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [graphicId], isNewDocument: false })
    },

    /**
     * set the width of the current page in mm
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} width     [description]
     */
    setPageWidth ({ commit, getters, dispatch }, width) {
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const id = '#' + getters.currentPageId
      const foliumLike = modifiedDom.querySelectorAll('foliaDesc *')
      const folium = [...foliumLike].find(folium =>
        folium.getAttribute('outer.verso') === id ||
        folium.getAttribute('inner.recto') === id ||
        folium.getAttribute('inner.verso') === id ||
        folium.getAttribute('outer.recto') === id ||
        folium.getAttribute('recto') === id ||
        folium.getAttribute('verso') === id)

      folium.setAttribute('width', width)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set page dimensions for scan of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [folium.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * set the width of the current page in mm
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} height     [description]
     */
    setPageHeight ({ commit, getters, dispatch }, height) {
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const id = '#' + getters.currentPageId
      const foliumLike = modifiedDom.querySelectorAll('foliaDesc *')
      const folium = [...foliumLike].find(folium =>
        folium.getAttribute('outer.verso') === id ||
        folium.getAttribute('inner.recto') === id ||
        folium.getAttribute('inner.verso') === id ||
        folium.getAttribute('outer.recto') === id ||
        folium.getAttribute('recto') === id ||
        folium.getAttribute('verso') === id)

      folium.setAttribute('height', height)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set page dimensions for scan of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [folium.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * set the x coordinate for the current page's fragment identifier
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} x     [description]
     */
    setPageFragX ({ commit, getters, dispatch }, x) {
      if (!x && x !== 0) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const graphic = surface.querySelector('graphic[type="facsimile"]')
      const graphicId = graphic.getAttribute('xml:id')

      const existingTarget = graphic.getAttribute('target')
      const basePath = existingTarget.split('#xywh')[0]

      let rotate = '&rotate=0'

      let fragment = existingTarget.split('#xywh')[1]
      const existingRotate = fragment?.split('rotate=')[1]

      if (fragment !== undefined) {
        const xywh = fragment.split('&rotate=')[0]
        fragment = '#xywh=' + x + ',' + xywh.split(',')[1] + ',' + xywh.split(',')[2] + ',' + xywh.split(',')[3]

        if (existingRotate !== undefined) {
          rotate = '&rotate=' + existingRotate
        }
      } else {
        const pageDim = getters.currentPageDimensions
        fragment = '#xywh=' + x + ',0,' + pageDim.width + ',' + pageDim.height
      }

      graphic.setAttribute('target', basePath + fragment + rotate)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set fragment identifier of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [graphicId], isNewDocument: false })
    },

    /**
     * set the y coordinate for the current page's fragment identifier
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} y     [description]
     */
    setPageFragY ({ commit, getters, dispatch }, y) {
      if (!y && y !== 0) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const graphic = surface.querySelector('graphic[type="facsimile"]')
      const graphicId = graphic.getAttribute('xml:id')

      const existingTarget = graphic.getAttribute('target')
      const basePath = existingTarget.split('#xywh')[0]

      let rotate = '&rotate=0'

      let fragment = existingTarget.split('#xywh=')[1]
      const existingRotate = fragment?.split('rotate=')[1]

      if (fragment !== undefined) {
        const xywh = fragment.split('&rotate=')[0]
        fragment = '#xywh=' + xywh.split(',')[0] + ',' + y + ',' + xywh.split(',')[2] + ',' + xywh.split(',')[3]

        if (existingRotate !== undefined) {
          rotate = '&rotate=' + existingRotate
        }
      } else {
        const pageDim = getters.currentPageDimensions
        fragment = '#xywh=0,' + y + ',' + pageDim.width + ',' + pageDim.height
      }

      // console.log('setting to ' + fragment + rotate)
      graphic.setAttribute('target', basePath + fragment + rotate)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set fragment identifier of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [graphicId], isNewDocument: false })
    },

    /**
     * set the w coordinate for the current page's fragment identifier
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} w     [description]
     */
    setPageFragW ({ commit, getters, dispatch }, w) {
      if (!w && w !== 0) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const graphic = surface.querySelector('graphic[type="facsimile"]')
      const graphicId = graphic.getAttribute('xml:id')

      const existingTarget = graphic.getAttribute('target')
      const basePath = existingTarget.split('#xywh')[0]

      let rotate = '&rotate=0'

      let fragment = existingTarget.split('#xywh=')[1]
      const existingRotate = fragment?.split('rotate=')[1]

      if (fragment !== undefined) {
        const xywh = fragment.split('&rotate=')[0]
        fragment = '#xywh=' + xywh.split(',')[0] + ',' + xywh.split(',')[1] + ',' + w + ',' + xywh.split(',')[3]

        if (existingRotate !== undefined) {
          rotate = '&rotate=' + existingRotate
        }
      } else {
        const pageDim = getters.currentPageDimensions
        fragment = '#xywh=0,0,' + w + ',' + pageDim.height
      }

      graphic.setAttribute('target', basePath + fragment + rotate)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set fragment identifier of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [graphicId], isNewDocument: false })
    },

    /**
     * set the h coordinate for the current page's fragment identifier
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} h     [description]
     */
    setPageFragH ({ commit, getters, dispatch }, h) {
      if (!h && h !== 0) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')
      const graphic = surface.querySelector('graphic[type="facsimile"]')
      const graphicId = graphic.getAttribute('xml:id')

      const existingTarget = graphic.getAttribute('target')
      const basePath = existingTarget.split('#xywh')[0]

      let rotate = '&rotate=0'

      let fragment = existingTarget.split('#xywh=')[1]
      const existingRotate = fragment?.split('rotate=')[1]

      if (fragment !== undefined) {
        const xywh = fragment.split('&rotate=')[0]
        fragment = '#xywh=' + xywh.split(',')[0] + ',' + xywh.split(',')[1] + ',' + xywh.split(',')[2] + ',' + h

        if (existingRotate !== undefined) {
          rotate = '&rotate=' + existingRotate
        }
      } else {
        const pageDim = getters.currentPageDimensions
        fragment = '#xywh=0,0,' + pageDim.width + ',' + h
      }

      graphic.setAttribute('target', basePath + fragment + rotate)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'set fragment identifier of ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [graphicId], isNewDocument: false })
    },

    /**
     * adds a system to the current page
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} xywh      [description]
     */
    addSystem ({ commit, getters, dispatch }, xywh) {
      if (!xywh || !('x' in xywh) || !('y' in xywh) || !('w' in xywh) || !('h' in xywh) || !('rotate' in xywh)) {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)
      if (!modifiedDom) {
        return null
      }

      const activeSystemId = getters.activeSystemId
      const surfaceId = getters.currentPageId
      const surface = modifiedDom.querySelector('surface[*|id="' + surfaceId + '"]')

      const xmlIDs = []

      // create layout if necessary
      if (!surface.hasAttribute('decls')) {
        const physDesc = modifiedDom.querySelector('physDesc')

        const physDescId = physDesc.hasAttribute('xml:id') ? physDesc.getAttribute('xml:id') : 'p' + uuid()
        if (!physDesc.hasAttribute('xml:id')) {
          physDesc.setAttribute('xml:id', physDescId)
        }

        const layoutDescId = physDesc.querySelector('layoutDesc[*|id]') ? physDesc.querySelector('layoutDesc').getAttribute('xml:id') : 'l' + uuid()
        // create layoutDesc if necessary
        if (!physDesc.querySelector('layoutDesc')) {
          const layoutDesc = document.createElementNS('http://www.music-encoding.org/ns/mei', 'layoutDesc')
          layoutDesc.setAttribute('xml:id', layoutDescId)
          xmlIDs.push(physDescId)
          physDesc.append(layoutDesc)
        } else {
          xmlIDs.push(layoutDescId)
        }

        const layoutDesc = physDesc.querySelector('layoutDesc')

        const layout = document.createElementNS('http://www.music-encoding.org/ns/mei', 'layout')
        const layoutId = 'l' + uuid()
        layout.setAttribute('xml:id', layoutId)
        layout.setAttribute('label', surface.hasAttribute('label') ? surface.getAttribute('label') : surface.getAttribute('n'))

        const rastrumDesc = document.createElementNS('http://www.music-encoding.org/ns/mei', 'rastrumDesc')

        layout.append(rastrumDesc)
        layoutDesc.append(layout)

        surface.setAttribute('decls', '#' + layoutId)
        xmlIDs.push(surfaceId)
      }

      const layoutId = surface.getAttribute('decls').substring(1)
      const layout = [...modifiedDom.querySelectorAll('layout')].find(layout => layout.getAttribute('xml:id') === layoutId)

      if (!layout.querySelector('rastrumDesc')) {
        const rastrumDesc = document.createElementNS('http://www.music-encoding.org/ns/mei', 'rastrumDesc')
        const rastrumDescId = 'd' + uuid()
        rastrumDesc.setAttribute('xml:id', rastrumDescId)
        layout.append(rastrumDesc)
      }

      // get relevant rastrumDesc
      const rastrumDesc = layout.querySelector('rastrumDesc')
      if (xmlIDs.length === 0) { // no layoutDesc or rastrumDesc created
        xmlIDs.push(layoutId)
      }
      // console.log('xmlIDs', xmlIDs)

      // no rastrum so far
      if (!activeSystemId || !rastrumDesc.querySelector('rastrum[*|id="' + activeSystemId + '"]')) {
        const rastrum = document.createElementNS('http://www.music-encoding.org/ns/mei', 'rastrum')
        const rastrumId = 'r' + uuid()
        rastrum.setAttribute('xml:id', rastrumId)
        rastrum.setAttribute('systems', 1)
        rastrum.setAttribute('system.height', xywh.h)
        rastrum.setAttribute('width', xywh.w)
        rastrum.setAttribute('system.leftmar', xywh.x)
        rastrum.setAttribute('system.topmar', xywh.y)
        rastrum.setAttribute('rotate', xywh.rotate)
        rastrumDesc.append(rastrum)

        dispatch('setActiveSystem', rastrumId)
      } else {
        const rastrum = rastrumDesc.querySelector('rastrum[*|id="' + activeSystemId + '"]')
        rastrum.setAttribute('system.height', xywh.h)
        rastrum.setAttribute('width', xywh.w)
        rastrum.setAttribute('system.leftmar', xywh.x)
        rastrum.setAttribute('system.topmar', xywh.y)
        rastrum.setAttribute('rotate', xywh.rotate)
      }

      sortRastrumsByVerticalPosition(rastrumDesc)
      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'adjust systems on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs, isNewDocument: false })
    },

    /**
     * set the left margin of the active system
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} x         [description]
     */
    setActiveSystemX ({ commit, getters, dispatch }, x) {
      if (typeof x === 'undefined') {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const systemId = getters.activeSystemId
      const rastrum = [...modifiedDom.querySelectorAll('rastrum')].find(rastrum => rastrum.getAttribute('xml:id') === systemId)

      rastrum.setAttribute('system.leftmar', x)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'adjust systems on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [rastrum.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * set the vertical position of the active system
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} x         [description]
     */
    setActiveSystemY ({ commit, getters, dispatch }, y) {
      if (typeof y === 'undefined') {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const systemId = getters.activeSystemId
      const rastrum = [...modifiedDom.querySelectorAll('rastrum')].find(rastrum => rastrum.getAttribute('xml:id') === systemId)

      rastrum.setAttribute('system.topmar', y)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'adjust systems on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [rastrum.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * set the width of the active system
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} x         [description]
     */
    setActiveSystemW ({ commit, getters, dispatch }, w) {
      if (typeof w === 'undefined') {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const systemId = getters.activeSystemId
      const rastrum = [...modifiedDom.querySelectorAll('rastrum')].find(rastrum => rastrum.getAttribute('xml:id') === systemId)

      rastrum.setAttribute('width', w)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'adjust systems on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [rastrum.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * set the height of the active system
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} x         [description]
     */
    setActiveSystemH ({ commit, getters, dispatch }, h) {
      if (typeof h === 'undefined') {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const systemId = getters.activeSystemId
      const rastrum = [...modifiedDom.querySelectorAll('rastrum')].find(rastrum => rastrum.getAttribute('xml:id') === systemId)

      rastrum.setAttribute('system.height', h)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'adjust systems on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [rastrum.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * set the rotation of the active system
     * @param {[type]} commit    [description]
     * @param {[type]} getters   [description]
     * @param {[type]} dispatch  [description]
     * @param {[type]} x         [description]
     */
    setActiveSystemRotate ({ commit, getters, dispatch }, rotate) {
      if (typeof rotate === 'undefined') {
        return null
      }
      const modifiedDom = getters.documentWithCurrentPage.cloneNode(true)

      if (!modifiedDom) {
        return null
      }

      const systemId = getters.activeSystemId
      const rastrum = [...modifiedDom.querySelectorAll('rastrum')].find(rastrum => rastrum.getAttribute('xml:id') === systemId)

      rastrum.setAttribute('rotate', rotate)

      const path = getters.currentDocPath
      const docName = getters.documentNameByPath(path)

      const param = getters.currentSurfaceIndexForCurrentDoc
      const baseMessage = 'adjust systems on ' + docName + ', p.'

      dispatch('loadDocumentIntoStore', { path: path, dom: modifiedDom })
      dispatch('logChange', { path: path, baseMessage, param, xmlIDs: [rastrum.getAttribute('xml:id')], isNewDocument: false })
    },

    /**
     * initializes a new diplomatic transcript for the current writing zone, if none exists yet
     * @param {*} param0
     * @returns
     */
    async initializeDiploTrans ({ commit, getters, dispatch }, { systemcount, rastrums: rastrumids, symlinkUrl }) {
      const existingDt = getters.diplomaticTranscriptForCurrentWz
      if (existingDt !== null) {
        // console.log('…current writing zone already has a diplomatic transcription')
        return null
      }

      // console.log('446 initializeDiploTrans:', systemcount, rastrumids)

      const appversion = await getters.config?.app?.version
      const filename = getters.currentDocPath.split('/').splice(-1)[0]
      const wzObj = getters.currentWritingZoneObject
      // console.log('446 initializeDiploTrans - wzObj:', wzObj)
      // const wzId = wzObj.id // getters.genDescForCurrentWritingZone.getAttribute('xml:id')
      // console.log(wzId, getters.genDescForCurrentWritingZone.getAttribute('xml:id'))
      const surfaceId = getters.currentPageId

      // const currentWritingZoneObject = getters.currentWritingZoneObject
      const rastrums = getters.rastrumsOnCurrentPage

      // console.log('\n\ngot this:')
      // console.log('currentWritingZoneObject', currentWritingZoneObject)
      // console.log('rastrums', rastrums)
      /*
      const wzBox = {
        left: parseInt(currentWritingZoneObject.xywh.split(',')[0]),
        top: parseInt(currentWritingZoneObject.xywh.split(',')[1]),
        right: (parseInt(currentWritingZoneObject.xywh.split(',')[0]) + parseInt(currentWritingZoneObject.xywh.split(',')[2])),
        bottom: (parseInt(currentWritingZoneObject.xywh.split(',')[1]) + parseInt(currentWritingZoneObject.xywh.split(',')[3]))
      }
      */
      const affectedStaves = []
      // console.log('rastrumids', rastrumids)
      rastrums.forEach((rastrum, i) => {
        // console.log('rastrum', rastrum, i + 1, rastrumids.find(id => id === rastrum.id))
        /*
        const rastrumBox = {
          left: parseInt(rastrum.px.x),
          top: parseInt(rastrum.px.y),
          right: (parseInt(rastrum.px.x) + parseInt(rastrum.px.w)),
          bottom: (parseInt(rastrum.px.y) + parseInt(rastrum.px.h))
        }
        if (wzBox.top <= rastrumBox.top &&
           wzBox.bottom >= rastrumBox.bottom &&
           wzBox.left <= rastrumBox.right &&
           wzBox.right >= rastrumBox.left) {
          affectedStaves.push({ n: i + 1, rastrum })
        }
        */
        if (rastrumids.find(id => id === rastrum.id)) {
          affectedStaves.push({ n: i + 1, rastrum })
        }
      })

      // console.log('affectedStaves: ', affectedStaves)

      // const annotatedTranscript = getters.annotatedTranscriptForWz

      // -----------------

      /*

        Diplo-Codierung ist bezogen auf die Seite, enthält aber nur die Systeme,
        die Teil der Writing Zone sind, und nur die dazu gehörigen Noten. Enthält
        alle Positionsangaben.

        Für die Darstellung wird dann die emptyPage geladen, und alle Noten werden
        da positionsgetreu reingeladen. Für die Anzeige wird dann die ganze Seite
        mit Verovio gerendert, und nur die viewBox auf das nötige Rechteck gesetzt.

      */

      // -----------------

      const diploTrans = await initializeDiploTrans(filename, wzObj, surfaceId, appversion, affectedStaves, systemcount)
      // const serializer = new XMLSerializer()
      // console.log(serializer.serializeToString(diploTrans))

      const dtPath = getters.currentWzDtPath
      const baseMessage = 'add diplomatic transcript at '
      const param = dtPath.split('/').splice(-1)[0]

      commit('ADD_AVAILABLE_DIPLOMATIC_TRANSCRIPT', dtPath)
      dispatch('loadDocumentIntoStore', { path: dtPath, dom: diploTrans })
      dispatch('logChange', { path: dtPath, baseMessage, param, xmlIDs: [], isNewDocument: true })

      if (!symlinkUrl) {
        const at = getters.annotatedTranscriptForCurrentWz.cloneNode(true)
        const systemIDs = [...diploTrans.querySelectorAll('draft system')].map(system => system.getAttribute('xml:id'))

        at.querySelectorAll('sb').forEach((sb, i) => {
          const path = '../diplomaticTranscripts/' + param + '#' + systemIDs[i]
          if (!sb.hasAttribute('xml:id')) {
            const id = 's' + uuid()
            sb.setAttribute('xml:id', id)
          }
          sb.setAttribute('corresp', path)
        })
        const pb = at.querySelector('pb') // intentionally picking the first pb only
        if (!pb.hasAttribute('xml:id')) {
          const id = 'p' + uuid()
          pb.setAttribute('xml:id', id)
        }
        const pbCorresp = '../' + filename + '#' + surfaceId
        pb.setAttribute('corresp', pbCorresp)

        const changedID = [at.querySelector('mdiv').getAttribute('xml:id')]

        const atPath = getters.currentWzAtPath
        const baseMessageAt = 'add references to diplomatic systems from sb elements at '
        const paramAt = atPath.split('/').splice(-1)[0]

        dispatch('loadDocumentIntoStore', { path: atPath, dom: at })
        dispatch('logChange', { path: atPath, baseMessage: baseMessageAt, param: paramAt, xmlIDs: changedID, isNewDocument: false })
      } else {
        // create a symlink file pointing to another AT
        const regularAtPath = getters.currentWzAtPath
        const symlinkPath = regularAtPath.replace('_at.xml', '_symlink.xml')
        const plistPath = symlinkPath.replace('data/sources/', '../../')

        const symlinkDom = document.implementation.createDocument('http://www.music-encoding.org/ns/mei', 'relation', null)
        const relation = symlinkDom.documentElement
        relation.setAttribute('xml:id', 'r' + uuid())
        relation.setAttribute('rel', 'symlink')
        relation.setAttribute('target', symlinkUrl)
        relation.setAttribute('plist', plistPath)

        const xmlPI = symlinkDom.createProcessingInstruction('xml', 'version="1.0" encoding="UTF-8"')
        const relaxngPI = symlinkDom.createProcessingInstruction('xml-model', 'href="../../../../rng/bw_module4_complete.rng" type="application/xml" schematypens="http://relaxng.org/ns/structure/1.0"')
        const schematronPI = symlinkDom.createProcessingInstruction('xml-model', 'href="../../../../rng/bw_module4_complete.rng" type="application/xml" schematypens="http://purl.oclc.org/dsdl/schematron"')

        symlinkDom.insertBefore(xmlPI, relation)
        symlinkDom.insertBefore(relaxngPI, relation)
        symlinkDom.insertBefore(schematronPI, relation)

        const baseMessageSym = 'add symlink to annotated transcript at '
        const paramSym = symlinkPath.split('/').splice(-1)[0]

        commit('ADD_AVAILABLE_AT_SYMLINK', symlinkPath)
        dispatch('loadDocumentIntoStore', { path: symlinkPath, dom: symlinkDom })
        dispatch('logChange', { path: symlinkPath, baseMessage: baseMessageSym, param: paramSym, xmlIDs: [], isNewDocument: true })
      }

      dispatch('setModal', 'commitmei')

      return diploTrans
    },

    /**
     * generates a diplomatic transcript from the current annotated transcript and one or more shapes
     * @param {*} param0
     */
    async diploTranscribe ({ commit, getters, dispatch }) {
      const shapesRefs = getters.diploTransActivationsInShapes
      const annotElemRef = getters.diploTransActivationsInAnnotTrans
      const atPath = getters.currentWzAtPath
      console.log(279, 668, 'diploTranscribe: annotElementRef =', annotElemRef, atPath)

      if (shapesRefs.length === 0 || !annotElemRef) {
        // console.log('??? shapesRefs, annotElemRef', shapesRefs, annotElemRef)
        return false
      }
      const currentWz = getters.currentWritingZoneObject
      if (!currentWz) {
        // console.log('??? currentWz', currentWz)
        return false
      }
      // console.log(785, annotElemRef)
      const atDoc = getters.annotatedTranscriptForCurrentWz.cloneNode(true)
      // atDoc.querySelectorAll(':not([*|id])').forEach(noid => console.log('no id:', noid))
      // console.log(785, annotElemRef.dtPath)

      let dtDoc = getters.documentByPath(annotElemRef.dtPath)?.cloneNode(true)
      if (!dtDoc) {
        const docload = new Promise((resolve, reject) => {
          const callback = ({ xml, dom }) => {
            console.log('loaded document:', xml, dom)
            dtDoc = dom
            resolve(dtDoc)
          }
          const errorCallback = (err) => {
            console.error('Error loading document:', err)
            reject(err)
          }
          dispatch('loadXmlFile', { path: annotElemRef.dtPath, callback, errorCallback })
        })
        await docload
      }
      const dtDocName = annotElemRef.dtPath.split('/').splice(-1)[0].replace('.xml', '')
      const svgDoc = getters.svgForCurrentPage
      // const meiDoc = getters.documentWithCurrentPage

      // check that all necessary documents are available
      if (!atDoc || !dtDoc || !svgDoc) {
        // console.log('??? at, dt, svg', atDoc, dtDoc, svgDoc)
        return false
      }

      let annotElem
      // in HTML an ID may not start with a digit, so a UUID is prefixed with a letter.
      // for special types a suffix might be added, so that the actual ID is letter + uuid + suffix.
      // getXUUID extracts the uuid, the letter and the optional suffix from such an ID, and returns null if the ID does not contain a uuid.
      const xuuid = getXUUID(annotElemRef.id)
      const isUUID = !!xuuid
      if (!isUUID) {
        console.warn('not a uuid!', annotElemRef.id)
        console.log('diploTranscribe search for', annotElemRef.name, '...')
        // TODO: annotElem = closest('staff') -> CSS
        if (annotElemRef.name === 'keyAccid') {
          const elem = atDoc.querySelector('staffDef[n="' + annotElemRef.staff + '"] keySig')
          const sig = elem.getAttribute('sig')
          const sign = +sig.substring(0, 1) * (sig.substring(1, 2) === 'f' ? -1 : 1)
          // console.log(279, 'sig:', sign, elem)
          annotElemRef.keySig = sign
        }
        /*
         else if (annotElemRef.name === 'clef') { // TODO: we don't need the next two clauses ... annotElementRef.id = has to be staff.id
          const elem = atDoc.querySelector('staffDef[n="' + annotElemRef.staff + '"] ' + annotElemRef.name)
          annotElemRef.id = elem.getAttribute('xml:id')
          console.log('diploTranscribe use', elem)
        } else if (annotElemRef.name === 'meterSig') {
          const elem = atDoc.querySelector('scoreDef ' + annotElemRef.name)
          annotElemRef.id = elem.getAttribute('xml:id')
          console.log('diploTranscribe use', elem)
        }
        */
      } else {
        console.log('annotElem', annotElemRef.id)
      }

      // TODO: keySig?
      const isSignatureElement = !isUUID && ['clef', 'keySig', 'keyAccid', 'meterSig'].indexOf(annotElemRef.name) > -1
      let keyBase = 0

      if (isSignatureElement) {
        // console.log(279, 'signature:', annotElemRef.name, annotElem)
        // TODO: do we need all staffs?
        const staffs = [...atDoc.querySelectorAll('staff[n="' + annotElemRef.staff + '"]')]
        annotElem = staffs[0]
        annotElemRef.id = annotElem.getAttribute('xml:id') // use the id of the staff
        const clefs = [...atDoc.querySelectorAll('staffDef[n="' + annotElemRef.staff + '"] clef')]
        const meters = [...atDoc.querySelectorAll('scoreDef meterSig')]
        console.log(279, 'found staff:', annotElem, annotElem.getAttribute('n'), staffs.length, clefs, meters)
        if (clefs.length > 0) {
          const shape = clefs[0].getAttribute('shape')
          const line = +clefs[0].getAttribute('line')
          annotElemRef.clef = { shape, line }
          const clefpos = (line - 1) * 2
          switch (shape) {
            case 'G':
              keyBase = clefpos + 1
              break
            case 'F':
              keyBase = clefpos + 2
              break
            case 'C':
              keyBase = clefpos + 5
              break
            default:
              keyBase = 0
              console.warn('unknown clef shape:', clefs[0].getAttribute('shape'))
              break
          }
          console.log(279, 'clef pos:', clefpos, 'keyBase:', keyBase % 7, 'shape:', clefs[0].getAttribute('shape'))
          annotElemRef.keyBase = keyBase % 7 // position of A for current clef
        }
        if (meters.length > 0) {
          const count = meters[0].getAttribute('count')
          const unit = meters[0].getAttribute('unit')
          const meter = { count: +count, unit: +unit }
          annotElemRef.meter = meter
          console.log(279, 'meterSig:', meter)
        }
      } else if (annotElemRef.name === 'barLine') {
        // for barlines, we need to get the measure element as reference
        annotElem = atDoc.querySelector('measure[*|id="' + annotElemRef.measure + '"]')
      } else if (annotElemRef.name === 'dots') {
        // get note instead of dot, as dots in AT are encoded as attributes, not elements (in DT as elements)
        // console.warn('\n\nLOOKING FOR A DOT!!!')
        annotElem = atDoc.querySelector('*[*|id="' + annotElemRef.id + '"]')
        const dotsCount = annotElem.getAttribute('dots') || 0
        const dotElems = atDoc.querySelectorAll('dot')
        console.log(6883, dotsCount, dotElems?.length)
        if (dotsCount > 0) {
          for (let i = 0; i < dotsCount; i++) {
            const dotElem = document.createElementNS('http://www.music-encoding.org/ns/mei', 'dot')
            dotElem.setAttribute('xml:id', annotElemRef.id + '_dot' + (i + 1)) // use note id + suffix for dot id
            annotElem.append(dotElem)
          }
          annotElem.removeAttribute('dots') // remove dots attribute, as we now have dot elements
          annotElem.removeAttribute('dot-corresp') // remove dot-corresp to the note, as we now have it on the dot elements [remove artefact]
          dispatch('logChange', { path: atPath, baseMessage: 'replace dots attribute with dot elements for ', param: annotElemRef.id, xmlIDs: [annotElem.getAttribute('xml:id')], isNewDocument: false })
          annotElem = annotElem.querySelector('dot:nth-of-type(1)') // select the first dot element for the reference
        } else {
          // TODO find dot idx from ellipse.@cx
          // set/add corresp on the right dot element
          // look for chord/note/rest
          const elliptElems = annotElem.parentElement.querySelectorAll('ellipse')
          const elliptElemsSorted = [...elliptElems].map(e => e.getAttribute('cx')).sort((a, b) => parseInt(a.getAttribute('cx')) - parseInt(b.getAttribute('cx')))
          const dotIdx = elliptElemsSorted.indexOf(annotElemRef.target) + 1 // get the index of the current dot from the sorted list of cx values, add 1 to get the dot number (starting from 1)
          console.log(6883, 'dot idx:', dotIdx, 'from cx values:', elliptElemsSorted, 'and target:', annotElemRef.target)
          annotElem = annotElem.querySelector('dot:nth-of-type(' + dotIdx + ')')
        }

        annotElem.removeAttribute('dot-corresp') // remove dot-corresp to the note, as we now have it on the dot elements [remove artefact]
        // console.log(6883, 'modified annotElem for dots:', new XMLSerializer().serializeToString(annotElem))
      } else {
        annotElem = atDoc.querySelector(annotElemRef.name + '[*|id="' + annotElemRef.id + '"]')
      }
      // check if element is already transcribed
      if (annotElem?.hasAttribute('corresp') && !annotElemRef.name === 'dots') {
        alert('Element has already been transcribed. Continuing. ', annotElem)
        // return null
        // ... or ask for unlink?
      }

      // debug messages
      // console.log('-------------------------> "' + (annotElemRef.name === 'dots' ? 'dot' : annotElem.localName) + '"')
      if (annotElem.localName === 'beam' || annotElem.localName === 'beamSpan') {
        // console.log('found beam:', annotElemRef)
      }

      // retrieve shapes
      const shapes = shapesRefs.map(shapeRef => svgDoc.querySelector('path[*|id="' + shapeRef.id + '"]'))
      // decides if new element is a control event
      const isAtControlEvent = ['slur', 'tie', 'dynam', 'trill', 'bTrem', 'fTrem', 'mRpt', 'halfmRpt', 'beatRpt', 'gliss'].indexOf(annotElemRef.name) !== -1

      // determine the staff in the AT
      let annotStaffN
      if (annotElemRef.name === 'barLine') {
        // TODO: find better value for staff of the barline
        annotStaffN = 1
        // console.log(278, 'found staff for barLine', annotStaffN, annotElemRef.name, annotElemRef.id, annotElem)
        annotElemRef.id = annotElem.getAttribute('xml:id') // use the id of the measure
      } else if (isSignatureElement) {
        console.log(279, 'Signature Element', annotElemRef.name)
        annotStaffN = annotElem.closest('staff')?.getAttribute('n') || annotElem.closest('staffDef')?.getAttribute('n') || 1
      } else if (!isAtControlEvent) {
        if (annotElem.hasAttribute('staff')) {
          annotStaffN = annotElem.getAttribute('staff')
          // console.log('691 found staff (a)', annotStaffN)
        } else {
          annotStaffN = annotElem.closest('staff')?.getAttribute('n') || annotElem.closest('staffDef')?.getAttribute('n') || 1
          // console.log('691 found staff (b)', annotStaffN)
        }
      } else if (isAtControlEvent) {
        if (annotElem.hasAttribute('staff')) {
          annotStaffN = annotElem.getAttribute('staff')
          // console.log('691 found staff (c)', annotStaffN)
        } else if (annotElem.hasAttribute('startid')) {
          const startid = annotElem.getAttribute('startid').split('#')[1]
          // console.log('startid', startid)
          const startElem = atDoc.querySelector('*[*|id="' + startid + '"]') // TODO?? annotElemRef.name +
          // console.log('startelem', startElem)
          annotStaffN = startElem.closest('staff').getAttribute('n')
          // console.log('691 found staff (d)', annotStaffN)
        } else {
          annotStaffN = annotElem.closest('staff')?.getAttribute('n') || annotElem.closest('staffDef')?.getAttribute('n') || 1
        }
      }
      // console.log('691 annotStaffN', annotStaffN)

      // the staff in the DT will be the same as in the AT
      const diploStaffN = String(annotStaffN).split(' ')[0] // dtDoc.querySelector('staffDef[n="' + annotStaffN + '"]').getAttribute('label')
      // console.log('diploStaffN', diploStaffN, getters.rastrumsOnCurrentPage)
      // console.log('staffDef', dtDoc.querySelector('staffDef'))
      // console.log('691 diploStaffN', diploStaffN)
      // get the rastrum for the staff

      const getDiplomaticSection = (annotElem) => {
        // TODO scoreDef/staffDef elements?
        const atMeasure = annotElem.closest('measure') || atDoc.querySelector(`measure[*|id=${annotElemRef.measure}]`)

        const getSystemId = (elem) => {
          let id = null
          let current = elem
          // jump add/del elements to find the section
          while (current && current?.parentElement?.localName !== 'section') {
            current = current.parentElement
          }
          // elem.previousElementSibling
          while (current && !id) {
            if (current.localName === 'sb' && current.hasAttribute('corresp')) {
              id = current.getAttribute('corresp').split('#')[1]
            }
            current = current.previousElementSibling
          }
          return id
        }

        const systemId = getSystemId(atMeasure)
        const dtSection = dtDoc.querySelector('system[*|id="' + systemId + '"] section')
        return dtSection
      }
      /*
      const annotBranch = []
      let parent = annotElem
      while (parent) {
        annotBranch.push(parent)
        if (parent?.previousElementSibling?.localName === 'sb') {
          console.log(712, parent, parent.previousElementSibling, parent.parentElement)
        }
        parent = parent.parentElement
      }
      console.log(712, 'annotBranch', annotBranch)
      */
      // console.log('got here 1 diploStaffN', diploStaffN)
      const diploSection = getDiplomaticSection(annotElem) // diploLayer.closest('measure') */
      console.log(712, 'diploSection', diploSection)
      // console.log('got here 2 diploSection', diploSection)
      const diploLayer = diploSection.querySelector('staff[n="' + diploStaffN + '"] layer') // dtDoc.querySelector('staff[n="' + annotStaffN + '"] layer')
      // console.log('got here 3 diploLayer', diploLayer)
      const diploStaffDef = diploSection.parentElement.querySelector('staffDef[n="' + diploStaffN + '"]')
      // console.log(712, 'diploSectionParent', diploSection.parentElement)
      // console.log(712, 'diploStaffDef', diploStaffDef)
      // console.log(712, 'diploStaffN', diploStaffN)
      // console.log('got here 4 diploStaffDef', diploStaffDef)
      const rastrumId = diploStaffDef.getAttribute('decls').split('#')[1]
      // console.log('got here 5 rastrumId', rastrumId)
      const rastrum = getters.rastrumsOnCurrentPage.find(rastrum => rastrum.id === rastrumId)
      // the top rastrum for the current system
      let topRastrum

      if (+diploStaffN === 1) {
        topRastrum = rastrum
        // console.log(712, 'topRastrum', topRastrum)
      } else {
        const topDiploStaffDef = diploSection.parentElement.querySelector('staffDef[n="1"]')
        const topRastrumId = topDiploStaffDef.getAttribute('decls').split('#')[1]
        topRastrum = getters.rastrumsOnCurrentPage.find(rastrum => rastrum.id === topRastrumId)
        // console.log(712, 'case 2 topRastrum', topRastrum)
      }

      // console.log('691 rastrum', rastrum, topRastrum)

      const rects = getters.osdRects
      // console.log('691 rects', rects)

      // determine the minimal x position of the DT element
      const bbox = { px: { x: null, y: null, w: null, h: null } }
      shapes.forEach((shape, i) => {
        const rendered = document.querySelector('path#' + shape.id)
        const rbox = rendered.getBBox()
        if (i === 0) {
          bbox.px.x = rbox.x
          bbox.px.y = rbox.y
          bbox.px.w = rbox.width
          bbox.px.h = rbox.height
        } else {
          bbox.px.x = Math.min(bbox.px.x, parseFloat(rbox.x))
          bbox.px.y = Math.min(bbox.px.y, parseFloat(rbox.y))
          bbox.px.w = Math.max(bbox.px.w, parseFloat(rbox.x) + parseFloat(rbox.width))
          bbox.px.h = Math.max(bbox.px.h, parseFloat(rbox.y) + parseFloat(rbox.height))
        }
      })
      const x = bbox.px.x

      // console.log('691 x', x)

      // convert x to mm, substracting the x and y position of the rastrum
      // which means that the origin is the top staff of the current system
      const mm = ((x - rastrum.px.x) / rects.ratio).toFixed(1)

      const origin = { x: rastrum.x, y: rastrum.y }

      const atControlEventsToUseSecondStaffProperly = ['fTrem', 'bTrem', 'mRpt', 'halfmRpt', 'beatRpt']
      const rastrumY = atControlEventsToUseSecondStaffProperly.includes(annotElemRef.name) ? rastrum.y : topRastrum.y

      const unrotatedPoint = {
        x: parseFloat(mm), y: parseFloat((((bbox.px.y) / rects.ratio) + +rects.image.y - rastrumY).toFixed(1))
      }
      const rotatedPoint = rotatePoint(unrotatedPoint, origin, rastrum.rotate)
      console.log(462, 'unrotatedPoint', unrotatedPoint, 'rotatedPoint', rotatedPoint, 'origin', origin, 'rastrum.rotate', rastrum.rotate)
      bbox.mm = {
        x: parseFloat(rotatedPoint.x.toFixed(1)),
        y: parseFloat(rotatedPoint.y.toFixed(1)),
        w: parseFloat(((bbox.px.w) / rects.ratio).toFixed(1)),
        h: parseFloat(((bbox.px.h) / rects.ratio).toFixed(1)),
        offX: parseFloat((rastrum.px.x / rects.ratio).toFixed(1))
      }
      const vuH = 8 / rastrum.h * bbox.mm.h
      bbox.vu = { h: vuH }

      const svgPath = '../svg/' + getters.currentSvgPath.split('/').splice(-1)[0]
      const correspPath = '../diplomaticTranscripts/' + dtDocName + '.xml#'
      const specialModes = {}
      if (getters.pitchClarificationLetterMode) {
        specialModes.pitchClarificationLetter = true
      }
      const diplomaticElement = generateDiplomaticElement(annotElem, shapes, bbox, svgPath, correspPath, annotElemRef, specialModes)

      // console.log(279, 'diplomaticElement', diplomaticElement, 'annotElemRef', annotElemRef)
      const isDtControlEvent = ['barLine', 'pedal', 'dir', 'dynam', 'tempo', 'curve', 'hairpin', 'trill', 'metaMark', 'word', 'fing', 'fermata', 'octave', 'line'].indexOf(diplomaticElement.localName) !== -1
      // console.log('691 diplomaticElement', diplomaticElement, 'isControlEvent: ' + isControlEvent)

      if (isDtControlEvent || isAtControlEvent) {
        diploSection.appendChild(diplomaticElement)
      } else {
        // Convert child nodes of diploLayer into an array
        const children = Array.from(diploLayer.children)

        // Find the index of the first child node with a greater x value
        const index = children.findIndex(child => child.hasAttribute('x') && (parseFloat(child.getAttribute('x')) > parseFloat(mm)))
        if (index !== -1) {
          // If such a node is found, insert diplomaticElement before this node
          diploLayer.insertBefore(diplomaticElement, children[index])
        } else {
          // If no such node is found, append diplomaticElement as the last child
          diploLayer.appendChild(diplomaticElement)
        }
      }

      // const deid = diplomaticElement.getAttribute('xml:id')
      const dtstr = new XMLSerializer().serializeToString(dtDoc)
      // console.log(dtstr.indexOf(deid))
      const dtDoc2 = new DOMParser().parseFromString(dtstr, 'application/xml')
      /* console.log(deid, dtDoc2.querySelector('*[*|id="' + deid + '"]'))
      const deids = Array.from(dtDoc2.querySelectorAll('*[*|id]')).map(e => e.getAttribute('xml:id')).filter(s => s.substring(0, 1) === 'd')
      console.log(deids, deid) */

      const dtPath = getters.currentWzDtPath
      const baseMessage = 'generate diplomatic transcription at '
      const param = dtPath.split('/').splice(-1)[0]

      for (const elem of [...dtDoc.querySelectorAll('*[*|id]')]) {
        if (elem.getAttribute('xml:id') === diplomaticElement.getAttribute('xml:id')) {
          console.log('found:', elem)
        }
      }

      await dispatch('loadDocumentIntoStore', { path: dtPath, dom: dtDoc2 })
      await dispatch('logChange', { path: dtPath, baseMessage, param, xmlIDs: [diploSection.getAttribute('xml:id')], isNewDocument: false })

      await dispatch('loadDocumentIntoStore', { path: atPath, dom: atDoc })
      await dispatch('logChange', { path: atPath, baseMessage, param, xmlIDs: [annotElemRef.id], isNewDocument: false })

      await dispatch('setActiveDiploTransElementId', diplomaticElement.getAttribute('xml:id'))
      dispatch('diploTransClear', false)
    },

    /**
     * transcribes a single shape as a DT element of the given type without a corresponding AT element.
     * The element is placed on the staff closest to the shape; only the DT is modified.
     * @param {*} param0
     * @param {*} param1 typeId: id of an entry in standaloneDtTypes; shape: the clicked SVG path
     */
    async diploTranscribe_withoutAT ({ getters, dispatch }, { typeId, shape }) {
      const type = standaloneDtTypes.find(t => t.id === typeId)
      const dtPath = getters.currentWzDtPath
      const dtDoc = getters.documentByPath(dtPath)?.cloneNode(true)
      const rects = getters.osdRects
      const rastrums = getters.rastrumsOnCurrentPage
      if (!type || !dtDoc || !shape) {
        return false
      }

      const rbox = shape.getBBox()
      const centerY = rbox.y + rbox.height / 2

      // find the staff whose rastrum is closest to the shape
      let nearest = null
      dtDoc.querySelectorAll('system staffDef').forEach(staffDef => {
        const rastrum = rastrums.find(r => r.id === staffDef.getAttribute('decls')?.split('#')[1])
        if (!rastrum) {
          return
        }
        const dist = Math.max(rastrum.px.y - centerY, centerY - (rastrum.px.y + rastrum.px.h), 0)
        if (!nearest || dist < nearest.dist) {
          nearest = { dist, rastrum, staffDef }
        }
      })
      if (!nearest) {
        console.warn('diploTranscribe_withoutAT: no staff found!')
        return false
      }

      const { rastrum, staffDef } = nearest
      const staffN = staffDef.getAttribute('n')
      const system = staffDef.closest('system')
      const diploSection = system.querySelector('section')
      const diploLayer = diploSection.querySelector('staff[n="' + staffN + '"] layer')
      const topRastrumId = system.querySelector('staffDef[n="1"]').getAttribute('decls').split('#')[1]
      const topRastrum = rastrums.find(r => r.id === topRastrumId)

      // same coordinate logic as in diploTranscribe: x relative to the staff's rastrum, y relative to the system's top rastrum
      const mmX = parseFloat(((rbox.x - rastrum.px.x) / rects.ratio).toFixed(1))
      const unrotatedPoint = { x: mmX, y: parseFloat(((rbox.y / rects.ratio) + +rects.image.y - topRastrum.y).toFixed(1)) }
      const rotatedPoint = rotatePoint(unrotatedPoint, { x: rastrum.x, y: rastrum.y }, rastrum.rotate)
      const bbox = {
        mm: {
          x: parseFloat(rotatedPoint.x.toFixed(1)),
          y: parseFloat(rotatedPoint.y.toFixed(1)),
          w: parseFloat((rbox.width / rects.ratio).toFixed(1)),
          h: parseFloat((rbox.height / rects.ratio).toFixed(1))
        }
      }
      bbox.vu = { h: 8 / rastrum.h * bbox.mm.h }

      const svgPath = '../svg/' + getters.currentSvgPath.split('/').splice(-1)[0]
      const element = generateStandaloneDiplomaticElement(type, [shape], bbox, svgPath, staffN)

      if (type.control) {
        diploSection.appendChild(element)
      } else {
        const next = Array.from(diploLayer.children).find(child => child.hasAttribute('x') && parseFloat(child.getAttribute('x')) > mmX)
        diploLayer.insertBefore(element, next || null)
      }

      const dtDoc2 = new DOMParser().parseFromString(new XMLSerializer().serializeToString(dtDoc), 'application/xml')
      await dispatch('loadDocumentIntoStore', { path: dtPath, dom: dtDoc2 })
      await dispatch('logChange', {
        path: dtPath,
        baseMessage: 'transcribe shape as ' + type.name + ' without AnnotTrans at ',
        param: dtPath.split('/').splice(-1)[0],
        xmlIDs: [diploSection.getAttribute('xml:id')],
        isNewDocument: false
      })
      await dispatch('setActiveDiploTransElementId', element.getAttribute('xml:id'))
    },

    /**
     * adds a page feature for a shape on the current page to the <physDesc> of the source file:
     * a <plateNum>, a <stamp> or a marginal note (both as <annot> inside <addDesc>). The shape is
     * recorded in a <zone> of the page's surface. The new element is activated in the XML editor.
     * @param {*} param0
     * @param {*} param1 type: 'plateNum', 'pageNum', 'stamp', 'marginalNote' or 'inkBlot'; shape: the clicked SVG path
     */
    async addPageFeature ({ getters, dispatch }, { type, shape }) {
      const page = getters.currentPageInfo
      const docPath = page && getters.documentPathByName(page.document)
      const doc = docPath && getters.documentByPath(docPath)?.cloneNode(true)
      const physDesc = doc?.querySelector('physDesc')
      const surface = doc?.querySelector('surface[*|id="' + page.id + '"]')
      const svgTarget = surface?.querySelector('graphic[type="shapes"]')?.getAttribute('target')
      if (!physDesc || !svgTarget || !shape) {
        console.warn('addPageFeature: no physDesc, SVG reference or shape found!')
        return false
      }

      // SVG coordinates are image pixels, so the shape's bbox directly gives the IIIF region
      const geometry = pageFeatureGeometry([shape.id], page, getters.osdRects)
      if (!geometry) {
        return false
      }

      // the element carrying @facs to the zone: <plateNum> or <annot> (which also wraps a <stamp>)
      let container
      if (type === 'plateNum') {
        container = appendNewElement(physDesc, 'plateNum')
        appendNewElement(container, 'num').textContent = '?'
      } else {
        const addDesc = physDesc.querySelector('addDesc') || appendNewElement(physDesc, 'addDesc')
        container = appendNewElement(addDesc, 'annot')
        if (type === 'marginalNote') {
          appendNewElement(container, 'add').textContent = '?'
        } else if (type === 'inkBlot') {
          appendNewElement(container, 'damage').setAttribute('type', 'inkBlot')
        } else if (type === 'pageNum') {
          const num = appendNewElement(container, 'num')
          num.setAttribute('type', 'pageNum')
          num.textContent = '?'
        } else {
          appendNewElement(container, 'stamp')
        }
      }
      addPageFeatureZone(surface, container, { type, shapeRef: svgTarget + '#' + shape.id, geometry })
      const element = container

      // the shape is no longer unassigned, but belongs to the page features
      const svgPath = getters.currentSvgPath
      const svgDom = getters.svgForCurrentPage.cloneNode(true)
      moveShapeToGroup(svgDom, shape.id, 'pageFeatures')

      await dispatch('loadDocumentIntoStore', { path: docPath, dom: doc })
      await dispatch('loadDocumentIntoStore', { path: svgPath, dom: svgDom })
      await dispatch('logChange', {
        path: docPath,
        baseMessage: 'add ' + type + ' to ',
        param: page.document,
        xmlIDs: [element.getAttribute('xml:id')],
        isNewDocument: false
      })
      await dispatch('logChange', {
        path: svgPath,
        baseMessage: 'add ' + type + ' to ',
        param: page.document,
        xmlIDs: [svgDom.querySelector('svg').getAttribute('id')],
        isNewDocument: false
      })
      await dispatch('setActiveDiploTransElementId', element.getAttribute('xml:id'))
    },

    /**
     * removes the active page feature (plateNum, stamp or marginal note) from the source file
     * and moves its shapes back to the unassigned group
     */
    async removePageFeature ({ getters, dispatch }) {
      const docPath = getters.activeXmlFilePath
      const doc = docPath && getters.documentByPath(docPath)?.cloneNode(true)
      const feature = findPageFeature(doc, getters.activeDiploTransElementId)
      if (!feature) {
        console.warn('removePageFeature: no page feature found!')
        return false
      }

      const { elem, zone } = feature
      const parentId = elem.parentElement.getAttribute('xml:id')
      const shapeIds = zone.getAttribute('corresp').split(' ').map(ref => ref.split('#')[1])
      zone.remove()
      elem.remove()

      const svgPath = getters.currentSvgPath
      const svgDom = getters.svgForCurrentPage.cloneNode(true)
      shapeIds.forEach(id => moveShapeToGroup(svgDom, id, 'unassigned'))

      const docName = getters.documentNameByPath(docPath)
      const baseMessage = 'remove ' + elem.localName + ' from '
      await dispatch('setActiveDiploTransElementId', null)
      await dispatch('loadDocumentIntoStore', { path: docPath, dom: doc })
      await dispatch('loadDocumentIntoStore', { path: svgPath, dom: svgDom })
      await dispatch('logChange', { path: docPath, baseMessage, param: docName, xmlIDs: [parentId], isNewDocument: false })
      await dispatch('logChange', { path: svgPath, baseMessage, param: docName, xmlIDs: [svgDom.querySelector('svg').getAttribute('id')], isNewDocument: false })
    },

    /**
     * adds a shape to, or removes it from the active page feature. The zone (pixel corners, IIIF link
     * and dimensions) is recalculated from the remaining shapes.
     * @param {*} param0
     * @param {*} param1 shape: the clicked SVG path; remove: true to remove, false to add the shape
     */
    async changePageFeatureShape ({ getters, dispatch }, { shape, remove }) {
      const docPath = getters.activeXmlFilePath
      const doc = docPath && getters.documentByPath(docPath)?.cloneNode(true)
      const feature = findPageFeature(doc, getters.activeDiploTransElementId)
      const page = getters.currentPageInfo
      const svgTarget = doc?.querySelector('surface[*|id="' + page?.id + '"] graphic[type="shapes"]')?.getAttribute('target')
      if (!feature || !svgTarget || !shape) {
        console.warn('changePageFeatureShape: no page feature, SVG reference or shape found!')
        return false
      }

      const { elem, zone } = feature
      const refs = zone.getAttribute('corresp').split(' ').filter(ref => ref.split('#')[1] !== shape.id)
      if (!remove) {
        refs.push(svgTarget + '#' + shape.id)
      }
      const geometry = pageFeatureGeometry(refs.map(ref => ref.split('#')[1]), page, getters.osdRects)
      if (!geometry) {
        return false
      }
      zone.setAttribute('corresp', refs.join(' '))
      setPageFeatureZoneGeometry(zone, geometry)

      const svgPath = getters.currentSvgPath
      const svgDom = getters.svgForCurrentPage.cloneNode(true)
      moveShapeToGroup(svgDom, shape.id, remove ? 'unassigned' : 'pageFeatures')

      const baseMessage = (remove ? 'remove shape from ' : 'add shape to ') + elem.localName + ' in '
      await dispatch('loadDocumentIntoStore', { path: docPath, dom: doc })
      await dispatch('loadDocumentIntoStore', { path: svgPath, dom: svgDom })
      await dispatch('logChange', { path: docPath, baseMessage, param: page.document, xmlIDs: [zone.getAttribute('xml:id')], isNewDocument: false })
      await dispatch('logChange', { path: svgPath, baseMessage, param: page.document, xmlIDs: [svgDom.querySelector('svg').getAttribute('id')], isNewDocument: false })
    },

    /**
     * creates an annotation for the current writing zone, linking to its AT or DT. The file is named after
     * page and writing zone, and stored in the folder of the annotation author.
     * @param {*} param0
     * @param {*} param1 link: 'at' or 'dt', the transcript the annotation refers to
     */
    async createAnnotation ({ getters, dispatch, commit }, { link }) {
      const wz = getters.currentWritingZoneObject
      if (!wz || getters.currentWzAnnotation) {
        return false
      }

      // siglum and page numbers follow the reconstruction that is opened (NK), not the source the page comes from
      const siglum = getters.documentByPath(getters.filepath)?.querySelector('titleStmt title[type="abbreviated"]')?.textContent.trim() || 'NK'
      const pageLabel = String(getters.currentPageInfo.label).padStart(2, '0')
      const prefix = siglum + pageLabel + '-' + String(wz.index + 1).padStart(2, '0')
      const root = getters.config.annotations?.root || 'data/annots'
      const id = 'a' + uuid()
      const path = root + '/' + siglum + '/' + prefix + '_' + id + '.xml'
      const dom = createAnnotationDom({
        id,
        plist: relativePath(path, link === 'dt' ? wz.diploTrans : wz.annotTrans),
        date: new Date().toISOString().split('T')[0]
      })

      commit('ADD_AVAILABLE_ANNOTATION', path)
      await dispatch('loadDocumentIntoStore', { path, dom })
      await dispatch('logChange', { path, baseMessage: 'add annotation ', param: path.split('/').pop(), xmlIDs: [], isNewDocument: true })
    },

    /**
     * sets heading and text of an annotation
     * @param {*} param0
     * @param {*} param1 path: path of the annotation; title: the heading; paragraphs: the text as array of
     * paragraphs, each an array of segments, which are either { text } or { ref: target, text } for a link
     */
    async updateAnnotation ({ getters, dispatch }, { path, title, paragraphs }) {
      const dom = getters.documentByPath(path)?.cloneNode(true)
      const annot = dom?.documentElement
      if (!annot) {
        return false
      }

      annot.querySelector('head title').textContent = title
      annot.querySelectorAll('p').forEach(p => p.remove())
      const createElement = name => dom.createElementNS(annot.namespaceURI, name)
      ;(paragraphs.length ? paragraphs : [[]]).forEach(segments => {
        const p = createElement('p')
        segments.forEach(segment => {
          if (segment.ref === undefined) {
            p.appendChild(dom.createTextNode(segment.text))
          } else {
            const ref = createElement('ref')
            if (segment.ref) {
              ref.setAttribute('target', segment.ref)
            }
            ref.textContent = segment.text
            p.appendChild(ref)
          }
        })
        annot.appendChild(p)
      })

      await dispatch('loadDocumentIntoStore', { path, dom })
      await dispatch('logChange', {
        path,
        baseMessage: 'edit annotation ',
        param: path.split('/').pop(),
        xmlIDs: [annot.getAttribute('xml:id')],
        isNewDocument: false
      })
    },

    /**
     * switches the annotation of the current writing zone between its AT and its DT. Entries of @plist
     * pointing to other writing zones are left untouched.
     * @param {*} param0
     * @param {*} param1 link: 'at' or 'dt'
     */
    async setAnnotationLink ({ getters, dispatch }, { link }) {
      const wz = getters.currentWritingZoneObject
      const path = getters.currentWzAnnotation?.path
      const dom = path && getters.documentByPath(path)?.cloneNode(true)
      if (!wz || !dom) {
        return false
      }

      const annot = dom.documentElement
      const own = [wz.annotTrans, wz.diploTrans]
      const refs = annot.getAttribute('plist').trim().split(/\s+/)
      const targets = plistTargets(path, annot.getAttribute('plist'))
      annot.setAttribute('plist', refs.map((ref, i) => own.includes(targets[i]) ? relativePath(path, link === 'dt' ? wz.diploTrans : wz.annotTrans) : ref).join(' '))

      await dispatch('loadDocumentIntoStore', { path, dom })
      await dispatch('logChange', {
        path,
        baseMessage: 'change link of annotation ',
        param: path.split('/').pop(),
        xmlIDs: [annot.getAttribute('xml:id')],
        isNewDocument: false
      })
    },

    /**
     * sets shapes of the current active element
     * @param {*} param0
     * @param {*} shapes
     */
    diploTranscribe_setShapes ({ commit, getters, dispatch }, { annotElem, shapes }) {
      console.log('diploTranscribe_setShapes', annotElem, shapes)

      const atDoc = getters.annotatedTranscriptForCurrentWz
      const dtDoc = getters.diplomaticTranscriptForCurrentWz.cloneNode(true)

      const atElem = atDoc.querySelector(annotElem.name + '[*|id="' + annotElem.id + '"]')
      const corresp = atElem.getAttribute('corresp')

      const dtElem = dtDoc.querySelector('*[*|id="' + corresp.split('#')[1] + '"]')
      console.log(753, 'searching for corresponding element in diplomatic transcript: ' + corresp + ', found this:\n', dtElem)
    },

    modifyXml ({ commit, getters, state, dispatch }, { filePath, id, val }) {
      const snippet = parser.parseFromString(val, 'application/xml')

      const errorNode = snippet.querySelector('parsererror')
      if (errorNode) {
        console.log('error while parsing')
        commit('SET_IS_WELLFORMED', false)
        commit('SET_TEMPORARY_XML_CODE', val)
        return
      } else {
        commit('SET_IS_WELLFORMED', true)
        commit('SET_TEMPORARY_XML_CODE', '')
      }

      const file = getters.documentByPath(filePath).cloneNode(true)
      // const elem = file.querySelector('*[*|id="' + id + '"]')
      const allElems = file.getElementsByTagName('*') // querySelectorAll('mdiv *')
      const elem = [...allElems].find(elem => elem.getAttribute('xml:id') === id)

      if (!elem) {
        console.error('@/store/data/index.js:modifyXml(): No element found with ID "#' + id + '" in file "' + filePath + '"') // eslint-disable-line no-console
        return
      }

      elem.replaceWith(snippet.documentElement)

      const baseMessage = 'manually adjust XML for '
      const param = '//' + elem.localName + '#' + id

      dispatch('loadDocumentIntoStore', { path: filePath, dom: file })
      dispatch('logChange', { path: filePath, baseMessage, param, xmlIDs: [id], isNewDocument: false })
    },

    /**
     * sets an attribute value of the currently active element in the
     * XML editor of the DiploTab
     * @param {*} param0
     * @param {*} param1
     * @returns
     */
    setActiveDiploTransElementAttValue ({ getters, dispatch }, { id, value }) {
      dispatch('setXmlReadOnlyLock', false)
      const filePath = getters.currentWritingZoneObject?.diploTrans
      const elemId = getters.activeDiploTransElementId
      const attName = id

      if (!filePath || !elemId) {
        return
      }
      const doc = getters.documentByPath(filePath)
      if (!doc) {
        return
      }

      const newDoc = doc.cloneNode(true)
      const elem = newDoc.querySelector('*[*|id="' + elemId + '"]')

      if (!elem) {
        return
      }

      elem.setAttribute(attName, value)
      const baseMessage = 'adjust XML for '
      const param = '//' + elem.localName + '#' + elemId

      console.log(3409, 'setActiveDiploTransElementAttValue', elemId, attName, value, 'for element', elem, 'in file', filePath)

      dispatch('loadDocumentIntoStore', { path: filePath, dom: newDoc })
      dispatch('logChange', { path: filePath, baseMessage, param, xmlIDs: [elemId], isNewDocument: false })
    },
    /**
     * removes current DT element
     */
    removeDTElement ({ getters, dispatch }) {
      const baseMessage = 'remove DT element'
      const dtElemId = getters.activeDiploTransElementId
      // console.log(6883, 'remove DT element', dtElemId)
      const oldAT = getters.annotatedTranscriptForCurrentWz
      const oldDT = getters.diplomaticTranscriptForCurrentWz
      if (oldAT && oldDT) {
        const dtElement = oldDT.querySelectorAll(`*[*|id="${dtElemId}"]`)
        const dtElemIds = [dtElemId]
        // select all IDs of child elements, too
        for (const dtElem of dtElement) {
          // console.log(890, dtElem)
          for (const e of dtElem.querySelectorAll('*[*|id]')) {
            dtElemIds.push(e.getAttribute('xml:id'))
          }
        }
        console.log(6883, 'remove DT element', dtElemIds)
        const atIds = new Set()
        const dtIds = new Set()
        const AT = oldAT.cloneNode(true)
        const atPath = getters.currentWzAtPath
        const DT = oldDT.cloneNode(true)
        const dtPath = getters.currentWzDtPath
        const correspList = AT.querySelectorAll('*[corresp]')
        const countLocalNames = {}
        for (const el of correspList) {
          const corresp = el.getAttribute('corresp')
          // check if any of the dtElemIds is included
          // console.log(6883, 'remove DT element', el.localName, corresp, dtElemIds)
          countLocalNames[el.localName] = (countLocalNames[el.localName] || 0) + 1
          dtElemIds.forEach(id => {
            if (corresp.includes(id)) {
              console.log(6883, 'remove DT element', corresp, 'because it includes', id)
            }
          })
          if (dtElemIds.some(id => corresp.includes(id))) {
            console.log(6883, 'remove DT element', corresp)
            atIds.add(el.getAttribute('xml:id'))
            const correspl = corresp.split(' ').filter(corresp => {
              // keep only those that do not point to any of the removed DT elements
              if (dtElemIds.indexOf(corresp.split('#')[1]) === -1) {
                return true
              }
              console.log(6883, 'remove corresp', corresp, 'from element', el)
              return false
            })
            // console.log('469', correspl)
            if (correspl.length > 0) {
              el.setAttribute('corresp', correspl.join(' '))
            } else {
              el.removeAttribute('corresp')
            }
          }
          if (atIds.length === 0) {
            console.error('no AT element found!')
          }
        }
        console.log(6883, 'remove DT element, count local names of AT elements with corresp to removed DT element:', countLocalNames)
        console.log(6883, 'remove DT element, dots:', Array.from(AT.querySelectorAll('dot')).map(dot => ({ id: dot.getAttribute('xml:id'), corresp: dot.getAttribute('corresp') })))
        const dtElem = DT.querySelectorAll(`*[*|id="${dtElemId}"]`)
        for (const el of dtElem) {
          // console.log(el)
          let parnode = el.parentElement
          let parid = null
          while (parnode && !parid) {
            parid = parnode.getAttribute('xml:id')
            parnode = parnode.parentElement
          }
          if (parid) {
            dtIds.add(parid)
            el.remove()
          } else {
            console.error('could not remove DT ' + dtElemId)
          }
        }
        dispatch('loadDocumentIntoStore', { path: atPath, dom: AT })
        dispatch('logChange', { path: atPath, baseMessage, param: ` ${dtElemId}`, xmlIDs: [...atIds], isNewDocument: false })
        dispatch('loadDocumentIntoStore', { path: dtPath, dom: DT })
        dispatch('logChange', { path: dtPath, baseMessage, param: ` ${dtElemId}`, xmlIDs: [...dtIds], isNewDocument: false })
        dispatch('setActiveDiploTransElementId', null)
      } else {
        console.warn('removeDTElement: no DT or AT!')
      }
    },
    /**
     * removes corresps in the AT that point to the removed DT element
     * @param {*} param0
     */
    removeOrphanCorresps ({ getters, dispatch }) {
      const oldAT = getters.annotatedTranscriptForCurrentWz
      const oldDT = getters.diplomaticTranscriptForCurrentWz
      if (oldAT && oldDT) {
        const atPath = getters.currentWzAtPath
        // const dtPath = getters.currentWzDtPath
        const AT = oldAT.cloneNode(true)
        const DT = oldDT.cloneNode(true)
        const correspList = AT.querySelectorAll('*[corresp]')
        const removedCorresps = []
        for (const el of correspList) {
          if (['pb', 'sb', 'annot'].includes(el.localName)) {
            continue
          }
          const corresp = el.getAttribute('corresp')
          const correspIds = corresp.split(' ').map(c => c.split('#')[1])
          const newCorresps = correspIds.filter(id => !!DT.querySelector(`*[*|id="${id}"]`))
          if (newCorresps.length !== correspIds.length) {
            const elname = el.localName
            console.log(6883, 'remove orphan corresp', corresp, 'from element', elname)
            removedCorresps.push(...correspIds.filter(id => !newCorresps.includes(id)))
            if (newCorresps.length > 0) {
              el.setAttribute('corresp', newCorresps.map(id => `#${id}`).join(' '))
            } else {
              el.removeAttribute('corresp')
            }
          }
        }
        console.log(6883, 'remove orphan corresps, removed corresps:', removedCorresps)
        dispatch('loadDocumentIntoStore', { path: atPath, dom: AT })
        dispatch('logChange', { path: atPath, baseMessage: 'remove orphan corresp to removed DT element', param: '', xmlIDs: removedCorresps, isNewDocument: false })
      } else {
        console.warn(6883, 'removeOrphanCorresps: no DT or AT!')
      }
    },
    /**
     * Toggle unclear state of transcription element in the diplomatic transcript by wrapping it in an <unclear> element or unwrapping it if already wrapped.
     * @param {object} provide `getters, setters`
     * @param {object} `dtElemId` the ID of the DT element to toggle the unclear status for
     */
    toggle_DTelement_unclear ({ getters, dispatch }, { dtElemId }) {
      const filePath = getters.currentWritingZoneObject?.diploTrans
      if (!filePath || !dtElemId) {
        return null
      }
      const oldDT = getters.documentByPath(filePath)
      if (!oldDT) {
        return null
      }
      const DT = oldDT.cloneNode(true)
      const dtElem = DT.querySelector(`*[*|id="${dtElemId}"]`)
      if (!dtElem) {
        console.error(`DT element ${dtElemId} not found!`)
        return
      }
      const parent = dtElem.parentElement
      console.log(735, 'toggle_DTelement_unclear', parent?.localName)
      // only wrap if not already wrapped
      if (parent?.localName !== 'unclear') {
        const wrapper = document.createElement('unclear')
        wrapper.setAttribute('xml:id', 'unclear_' + dtElemId) // or generate new id?
        wrapper.setAttribute('reason', 'unclear in source')
        dtElem.replaceWith(wrapper)
        wrapper.appendChild(dtElem)

        console.log(735, 'wrapped element', wrapper)

        const baseMessage = 'mark DT element as unclear'
        const param = ` ${dtElemId}`
        dispatch('loadDocumentIntoStore', { path: filePath, dom: DT })
        dispatch('logChange', { path: filePath, baseMessage, param, xmlIDs: [wrapper.parentElement.getAttribute('xml:id')], isNewDocument: false })
      } else {
        // unwrap
        const grandparent = parent.parentElement
        parent.replaceWith(...parent.childNodes)

        const baseMessage = 'unmark DT element as unclear'
        const param = ` ${dtElemId}`
        dispatch('loadDocumentIntoStore', { path: filePath, dom: DT })
        dispatch('logChange', { path: filePath, baseMessage, param, xmlIDs: [grandparent.getAttribute('xml:id')], isNewDocument: false })
      }
    }
  },

  /**
   * @namespace store.data.getters
   */
  getters: {
    /**
     * retrieves an array of tileSources for OpenSeadragon
     * @memberof store.data.getters
     * @param  {Object} state              The vuex state of the current module
     * @param  {Object} getters            The getters of the current module
     * @param  {Object} rootState          The vuex root state, which can be used to access stuff from other modules
     * @param  {Object} rootGetters        The root getters, which allow access to getters from other modules
     * @param  {String} path               The Git path of the document in question
     * @return {[type]}                    An array of tileSources, for use with OpenSeadragon
     */
    /* documentPagesForOSD: (state, getters, rootState, rootGetters) => (path) => {
      const resolveFoliumLike2Surfaces = (arr, foliumLike) => {
        const type = foliumLike.localName
        if (type === undefined) {
          // this is a textnode
        } else if (type === 'bifolium') {
          if (foliumLike.hasAttribute('outer.recto')) {
            arr.push(foliumLike.getAttribute('outer.recto'))
          }
          if (foliumLike.hasAttribute('inner.verso')) {
            arr.push(foliumLike.getAttribute('inner.verso'))
          }

          foliumLike.childNodes.forEach(child => {
            resolveFoliumLike2Surfaces(arr, child)
          })

          if (foliumLike.hasAttribute('inner.recto')) {
            arr.push(foliumLike.getAttribute('inner.recto'))
          }
          if (foliumLike.hasAttribute('outer.verso')) {
            arr.push(foliumLike.getAttribute('outer.verso'))
          }
        } else if (type === 'folium' || type === 'unknownFoliation') {
          if (foliumLike.hasAttribute('recto')) {
            arr.push(foliumLike.getAttribute('recto'))
          }

          foliumLike.childNodes.forEach(child => {
            resolveFoliumLike2Surfaces(arr, child)
          })

          if (foliumLike.hasAttribute('verso')) {
            arr.push(foliumLike.getAttribute('verso'))
          }
        } else {
          // continue searching for child elements, like when nested inside an add or so
          foliumLike.childNodes.forEach(child => {
            resolveFoliumLike2Surfaces(arr, child)
          })
        }
      }

      const arr = []
      const mei = state.documents[path]
      if (!mei) {
        return []
      }

      mei.querySelectorAll('foliaDesc > *').forEach(foliumLike => {
        resolveFoliumLike2Surfaces(arr, foliumLike)
      })

      arr.forEach((link, i) => {
        if (link.startsWith('#')) {
          arr[i] = mei.querySelector('surface[*|id = "' + link.substring(1) + '"]')
        } else {
          const relativePath = link.split('#')[0]
          const id = link.split('#')[1]
          const folder = relativePath.split('/')[relativePath.split('/').length - 2]

          const fullPath = getters.documentPathByName(folder)
          const file = getters.documentByPath(fullPath)
          arr[i] = file.querySelector('surface[*|id = "' + id + '"]')
        }
      })

      arr.forEach((surface, n) => {
        const graphic = surface.querySelector('graphic[type="facsimile"]')
        // const i = n + 1
        // const page = mei.querySelector('page:nth-child(' + i + ')')

        const surfaceId = surface.getAttribute('xml:id').trim()

        const mei = surface.closest('mei')
        const allFolia = mei.querySelector('foliaDesc *')
        const match = '#' + surfaceId
        const folium = allFolia.find(folium =>
          folium.getAttribute('outer.recto') === match ||
          folium.getAttribute('inner.verso') === match ||
          folium.getAttribute('inner.recto') === match ||
          folium.getAttribute('outer.verso') === match ||
          folium.getAttribute('recto') === match ||
          folium.getAttribute('verso') === match)

        const obj = {}
        const target = graphic.getAttributeNS('', 'target').trim()

        obj.uri = target
        obj.id = surfaceId
        obj.n = surface.hasAttribute('n') ? surface.getAttributeNS('', 'n').trim() : n
        obj.label = surface.hasAttribute('label') ? surface.getAttributeNS('', 'label').trim() : n
        obj.width = parseInt(graphic.getAttributeNS('', 'width').trim(), 10)
        obj.height = parseInt(graphic.getAttributeNS('', 'height').trim(), 10)
        obj.hasSvg = surface.querySelector('graphic[type="shapes"]') !== null // exists(graphic[@type='svg']) inside relevant /surface
        obj.hasZones = surface.querySelector('zone') !== null // exists(mei:zone) inside relevant /surface
        obj.hasFragment = target.indexOf('#xywh=') !== -1
        obj.foliumId = folium.getAttribute('xml:id').trim()
        obj.mmWidth = folium.getAttribute('width')
        obj.mmHeight = folium.getAttribute('height')

        if (!surface.hasAttribute('decls')) {
          obj.systems = -2
        } else {
          const layoutId = surface.getAttribute('decls')?.substring(1)
          const layout = mei.querySelector('layout[*|id="' + layoutId + '"]')

          if (!layout) {
            obj.systems = -1
          } else {
            obj.systems = layout.querySelectorAll('rastrum').length
          }
        }

        arr[n] = obj
      })
      return arr
    }, */

    documentPagesForSidebars: (state, getters) => (path) => {
      const resolveFoliumLike2Surfaces = (arr, foliumLike) => {
        const type = foliumLike.localName
        if (type === undefined) {
          // this is a textnode
        } else if (type === 'bifolium') {
          if (foliumLike.hasAttribute('outer.recto')) {
            arr.push(foliumLike.getAttribute('outer.recto'))
          }
          if (foliumLike.hasAttribute('inner.verso')) {
            arr.push(foliumLike.getAttribute('inner.verso'))
          }

          foliumLike.childNodes.forEach(child => {
            resolveFoliumLike2Surfaces(arr, child)
          })

          if (foliumLike.hasAttribute('inner.recto')) {
            arr.push(foliumLike.getAttribute('inner.recto'))
          }
          if (foliumLike.hasAttribute('outer.verso')) {
            arr.push(foliumLike.getAttribute('outer.verso'))
          }
        } else if (type === 'folium' || type === 'unknownFoliation') {
          if (foliumLike.hasAttribute('recto')) {
            arr.push(foliumLike.getAttribute('recto'))
          }

          foliumLike.childNodes.forEach(child => {
            resolveFoliumLike2Surfaces(arr, child)
          })

          if (foliumLike.hasAttribute('verso')) {
            arr.push(foliumLike.getAttribute('verso'))
          }
        } else {
          // continue searching for child elements, like when nested inside an add or so
          foliumLike.childNodes.forEach(child => {
            resolveFoliumLike2Surfaces(arr, child)
          })
        }
      }

      const arr = []
      const mei = state.documents[path]
      if (!mei) {
        return []
      }

      mei.querySelectorAll('foliaDesc > *').forEach(foliumLike => {
        resolveFoliumLike2Surfaces(arr, foliumLike)
      })

      const encodingDescClasses = mei.querySelector('encodingDesc').getAttribute('class').trim().replace(/s+/, ' ').split(' ')
      const isReconstruction = encodingDescClasses.indexOf('#bw_document_reconstruction') !== -1

      const name = getters.documentNameByPath(path)

      arr.forEach((link, i) => {
        if (link.startsWith('#')) {
          arr[i] = { name, surface: mei.querySelector('surface[*|id = "' + link.substring(1) + '"]') }
        } else {
          const relativePath = link.split('#')[0]
          const id = link.split('#')[1]
          const folder = relativePath.split('/')[relativePath.split('/').length - 2]

          const fullPath = getters.documentPathByName(folder)
          const file = getters.documentByPath(fullPath)
          if (!file) {
            arr[i] = { available: false, name: folder }
          } else {
            arr[i] = { available: true, name: folder, surface: file.querySelector('surface[*|id = "' + id + '"]') }
          }
        }
      })

      arr.forEach((page, n) => {
        if (page.available) {
          const name = page.name
          const surface = page.surface
          const graphic = surface.querySelector('graphic[type="facsimile"]')
          const i = n + 1
          // const page = mei.querySelector('page:nth-child(' + i + ')')

          const surfaceId = surface.getAttribute('xml:id').trim()
          const surfaceIndex = surface.getAttribute('n').trim()

          const mei = surface.closest('mei')
          const allFolia = mei.querySelectorAll('foliaDesc *')
          const match = '#' + surfaceId
          const folium = [...allFolia].find(folium =>
            folium.getAttribute('outer.recto') === match ||
            folium.getAttribute('inner.verso') === match ||
            folium.getAttribute('inner.recto') === match ||
            folium.getAttribute('outer.verso') === match ||
            folium.getAttribute('recto') === match ||
            folium.getAttribute('verso') === match)

          const obj = {}

          const target = graphic.getAttributeNS('', 'target').trim()
          const surfaceN = surface.hasAttribute('n') ? surface.getAttributeNS('', 'n').trim() : i
          const surfaceLabel = surface.hasAttribute('label') ? surface.getAttributeNS('', 'label').trim() : surfaceN
          const label = !isReconstruction ? i : surfaceLabel

          const position = (folium.getAttribute('outer.recto') === match ||
            folium.getAttribute('inner.recto') === match ||
            folium.getAttribute('recto') === match)
            ? 'recto'
            : 'verso'

          obj.uri = target
          obj.id = surfaceId
          obj.label = label
          obj.surfaceModernIndex = surfaceIndex
          obj.modernLabel = isReconstruction ? label : surfaceLabel

          obj.document = name

          obj.width = parseInt(graphic.getAttributeNS('', 'width').trim(), 10)
          obj.height = parseInt(graphic.getAttributeNS('', 'height').trim(), 10)

          obj.foliumId = folium.getAttribute('xml:id').trim()
          obj.mmWidth = parseFloat(folium.getAttribute('width'))
          obj.mmHeight = parseFloat(folium.getAttribute('height'))
          obj.position = position

          obj.hasSvg = surface.querySelector('graphic[type="shapes"]') !== null // exists(graphic[@type='svg']) inside relevant /surface
          obj.zones = [...surface.querySelectorAll('zone')].map(zone => {
            const genDesc = {}
            genDesc.id = zone.getAttribute('data').substring(1)
            genDesc.zone = zone.getAttribute('xml:id')
            const gd = mei.querySelector('genDesc[*|id="' + genDesc.id + '"]')

            if (!gd) {
              // this seems to be necessary for when getters don't have latest values for a freshly added gd yet. Eventually resolves all fine, but admittedly doesn't feel correct.
              return null
            }

            genDesc.label = gd ? gd.getAttribute('label') : ''
            genDesc.svg = gd ? gd.getAttribute('corresp') : ''
            return genDesc
          }).filter(genDesc => genDesc !== null)

          obj.zonesCount = obj.zones.length // exists(mei:zone) inside relevant /surface
          obj.hasFragment = target.indexOf('#xywh=') !== -1

          if (!surface.hasAttribute('decls')) {
            obj.systems = 0
          } else {
            const layoutId = surface.getAttribute('decls')?.substring(1)
            const layout = [...surface.closest('mei').querySelectorAll('layout')].find(layout => layout.getAttribute('xml:id') === layoutId)

            if (!layout) {
              obj.systems = 0
            } else {
              obj.systems = layout.querySelectorAll('rastrum').length
            }
          }

          arr[n] = obj
        } else {
          const name = page.name
          const i = n + 1

          const obj = {}
          obj.document = name
          obj.label = 'loading data for page ' + i
        }
      })
      return arr
    },

    /**
     * retrieves the path of a document by its name
     * @memberof store.data.getters
     * @param  {[type]} state              The vuex state of the current module
     * @param  {[type]} name               The name of the document for which the path shall be retrieved
     * @return {[type]}                    The path of the document
     */
    documentPathByName: state => (name) => state.documentNamePathMapping[name],

    /**
     * retrieves the name of a document by its path
     * @memberof store.data.getters
     * @param  {[type]} state              The vuex state of the current module
     * @param  {[type]} path               The path of the document for which the name shall be retrieved
     * @return {[type]}                    The name of the document
     */
    documentNameByPath: state => (path) => state.documentNamePathMapping[path],

    /**
     * retrieves a document by its path
     * @memberof store.data.getters
     * @param  {[type]} state              The vuex state of the current module
     * @param  {[type]} path               The path of the document for which the name shall be retrieved
     * @return {[type]}                    The document
     */
    documentByPath: state => (path) => state.documents[path],

    /**
     * retrieves the path of a document by a given surface ID
     * @memberof store.data.getters
     * @param  {[type]} state              The vuex state of the current module
     * @param  {[type]} surfaceId          The ID of a surface contained in the sought document
     * @return {[type]}                    The path of the document
     */
    documentPathBySurfaceId: state => (surfaceId) => {
      const docs = Object.entries(state.documents)
      const document = docs.find(doc => {
        const dom = doc[1]
        const elem = dom.querySelector('#' + surfaceId)
        return elem !== null
      })
      return document !== undefined ? document[0] : null
    },

    /**
     * returns the xml:id of the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageId: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const arr = getters.documentPagesForSidebars(path)
      let out = null

      try {
        const surface = arr[pageIndex]
        out = surface.id
      } catch (err) {
        // console.log('Unable to find surface: ' + err)
      }
      return out
    },

    /**
     * returns the index of the current surface in its modern document
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentSurfaceIndexForCurrentDoc: (state, getters) => {
      try {
        const doc = getters.documentWithCurrentPage
        const allSurfaces = [...doc.querySelectorAll('surface')]
        const surfaceIndex = allSurfaces.findIndex(surface => surface.getAttribute('xml:id') === getters.currentPageId) + 1
        return surfaceIndex
      } catch (err) {
        return -1
      }
    },

    /**
     * retrieves the path for the currently relevant MEI file
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentDocPath: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)
      if (pages.length === 0) {
        return null
      }

      const page = pages[pageIndex]

      if (!page) {
        return null
      }

      const docName = page.document
      const docPath = getters.documentPathByName(docName)

      return docPath
    },

    /**
     * retrieves the path of the SVG file for currently visible page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentSvgPath: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }

      const docName = page.document
      const surfaceId = page.id
      const docPath = getters.documentPathByName(docName)
      const dom = getters.documentByPath(docPath)
      if (!dom) {
        return null
      }

      const surface = dom.querySelector('surface[*|id="' + surfaceId + '"]')
      const svgGraphic = surface.querySelector('graphic[type="shapes"]')
      if (!svgGraphic) {
        return null
      }
      const svgFileRelativeLink = svgGraphic.getAttribute('target')
      const svgFilePath = docPath.split(docName + '.xml')[0] + svgFileRelativeLink.substring(2)

      return svgFilePath
    },

    /**
     * retrieves the path of the annotated transcript for currently selected writing zone
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentWzAtPath: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }

      // let z = -1
      const wz = getters.writingZonesOnCurrentPage.find((wz, zi) => {
        const found = wz.id === getters.activeWritingZone
        // if (found) z = zi
        return found
      })
      if (!wz) return null

      return wz.annotTrans
      /* const docName = page.document
      const docPath = getters.documentPathByName(docName)
      const meipath = docPath.split(docName + '.xml')[0] + 'annotatedTranscript/' + docName + '_p' + String(pageIndex + 1).padStart(3, '0') + '_wz' + String(z + 1).padStart(2, '0') + '_at.xml'
      return meipath */
    },

    /**
     * retrieves the path of the diplomatic transcript for currently selected writing zone
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentWzDtPath: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }

      // let z = -1
      const wz = getters.writingZonesOnCurrentPage.find((wz, zi) => {
        const found = wz.id === getters.activeWritingZone
        // if (found) z = zi
        return found
      })
      if (!wz) return null

      return wz.diploTrans
      /* const docName = page.document
      const docPath = getters.documentPathByName(docName)
      const meipath = docPath.split(docName + '.xml')[0] + 'annotatedTranscript/' + docName + '_p' + String(pageIndex + 1).padStart(3, '0') + '_wz' + String(z + 1).padStart(2, '0') + '_at.xml'
      return meipath */
    },

    /**
     * retrieves the writing zones covered by the currently active Annotated Transcript
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    currentAtWzIds: (state, getters) => {
      const at = getters.annotatedTranscriptForCurrentWz
      if (!at) return []

      const source = at.querySelector('source')
      if (!source || !source.hasAttribute('target')) return []

      const target = source.getAttribute('target')
      const arr = target.trim().split(/\s+/)
      console.log(482, arr)

      return arr
    },

    /**
     * retrieves the svg file of the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    svgForCurrentPage: (state, getters) => {
      const svgFilePath = getters.currentSvgPath
      if (svgFilePath === null) {
        return null
      }

      const svgDom = getters.documentByPath(svgFilePath)
      // console.log(svgFilePath, svgDom)
      // JPV: in store is now an XMLDocument *or* an Element
      return svgDom
    },

    /**
       * retrieves an annotated transcript for a given path
       * @param  {[type]} state                 [description]
       * @param  {[type]} getters               [description]
       * @returns an annotated transcript for the current writing zone, or null if no annotated transcript is available for the current writing zone
     */
    annotatedTranscriptForCurrentWz: (state, getters) => {
      // console.log(6883, 'get annotated transcript for current wz')
      const path = getters.currentWzAtPath
      if (!path) {
        return null
      }
      if (getters.availableAnnotatedTranscripts.indexOf(path) === -1) {
        const atSymlinkTarget = getters.atSymlinkForCurrentWz
        const symlinkDom = getters.documentByPath(atSymlinkTarget)
        if (!symlinkDom) {
          return null
        }
        const target = symlinkDom.documentElement.getAttribute('target').replace('../../', 'data/sources/')
        if (!target) {
          return null
        }
        const linkedAtDom = getters.documentByPath(target)
        if (!linkedAtDom) {
          return null
        }
        return linkedAtDom.cloneNode(true)
      }

      const atDom = getters.documentByPath(path)

      if (!atDom) {
        return null
      }
      return atDom.cloneNode(true)
    },

    /**
     * retrieves a prepared annotated transcript for the current writing zone
     * @param {*} state   [description]
     * @param {*} getters [description]
     * @returns annotated transcript prepared for rendering with Verovio
     */
    annotatedTranscriptForCurrentWzPrepared: (state, getters) => {
      const atDom = getters.annotatedTranscriptForCurrentWz

      if (!atDom) {
        return null
      }
      const preparedAtDom = prepareAtDomForRendering(atDom.cloneNode(true))

      return preparedAtDom
    },

    /**
     * retrieves the path of the symlink target for the currently active Annotated Transcript
     */
    atSymlinkForCurrentWz: (state, getters) => {
      const path = getters.currentWzAtPath
      if (!path) {
        return null
      }

      const symlinkPath = path.replace('_at.xml', '_symlink.xml')
      if (!symlinkPath) {
        return null
      }

      return symlinkPath
    },

    resolvedAtSymlinkForCurrentWz: (state, getters) => {
      const originalPath = getters.currentWzAtPath

      if (!originalPath) {
        return null
      }

      if (getters.availableAnnotatedTranscripts.indexOf(originalPath) !== -1) {
        return originalPath
      }

      const symlinkPath = originalPath.replace('_at.xml', '_symlink.xml')

      if (getters.availableAtSymlinks.indexOf(symlinkPath) === -1) {
        return null
      }

      const symlinkDom = getters.documentByPath(symlinkPath)
      if (!symlinkDom) {
        return symlinkPath
      }

      const target = symlinkDom.documentElement.getAttribute('target').replace('../../', 'data/sources/')
      if (!target) {
        return symlinkPath
      }

      return target
    },

    /**
     * retrieves an diplomatic transcript for a given path
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    diplomaticTranscriptForCurrentWz: (state, getters) => {
      const path = getters.currentWzDtPath
      if (getters.availableDiplomaticTranscripts.indexOf(path) === -1) {
        return null
      }

      const dtDom = getters.documentByPath(path)

      if (!dtDom) {
        return null
      }

      return dtDom.cloneNode(true)
    },

    /**
     * retrieves the document with the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    documentWithCurrentPage: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }
      const docName = page.document
      const docPath = getters.documentPathByName(docName)
      const dom = getters.documentByPath(docPath)

      return dom
    },

    /**
     * retrieves the details about the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageInfo: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }
      return page
    },

    /**
     * gets genDesc for current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    genDescForCurrentPage: (state, getters) => {
      const dom = getters.documentWithCurrentPage
      const surfaceId = getters.currentSurfaceId

      if (!dom || !surfaceId) {
        return null
      }

      const genDescPage = dom.querySelector('genDesc[corresp="#' + surfaceId + '"]')

      return genDescPage
    },

    /**
     * retrieves the genDesc for current writingZone
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    genDescForCurrentWritingZone: (state, getters) => {
      const genDescPage = getters.genDescForCurrentPage
      const writingZoneId = getters.activeWritingZone

      if (!genDescPage || !writingZoneId) {
        return null
      }
      const genDescWritingZone = [...genDescPage.children].find(wz => wz.getAttribute('xml:id') === writingZoneId)
      return genDescWritingZone
    },

    /**
     * retrieves the genDesc for current writingLayer
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    genDescForCurrentWritingLayer: (state, getters) => {
      const genDescPage = getters.genDescForCurrentPage
      const writingLayerId = getters.activeWritingLayer

      if (!genDescPage || !writingLayerId) {
        return null
      }
      const genDescWritingLayer = [...genDescPage.querySelectorAll('genState')].find(wz => wz.getAttribute('xml:id') === writingLayerId)
      return genDescWritingLayer
    },

    /**
     * retrieves the final writingLayer in the currently active writingZone
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    genDescForFinalWritingLayerInCurrentWritingZone: (state, getters) => {
      const genDescWritingZone = getters.genDescForCurrentWritingZone

      if (!genDescWritingZone) {
        return null
      }

      const writingLayer = genDescWritingZone.querySelector('genState[class~="#geneticOrder_finalState"]')
      return writingLayer
    },

    /**
     * gets the current page object from documentPagesForSidebars
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageDetails: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      return page
    },

    /**
     * retrieves the xml:id of the currently displayed surface
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentSurfaceId: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }
      const surfaceId = page.id
      return surfaceId
    },

    /**
     * the OSD tileSource for the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    osdTileSourceForCurrentPage: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page || !page.uri) {
        return null
      }

      const rects = getters.osdRects
      if (!rects) {
        return null
      }

      // TiledImage is rotated by center so we have to correct the position ...
      const rotorigin = rotatePoint(new OpenSeadragon.Point(0, 0), new OpenSeadragon.Point(rects.image.w / 2, rects.image.h / 2), rects.rotation)
      // console.log('image correction', rotorigin)

      const tileSource = {
        tileSource: page.uri,
        x: rects.image.x + rotorigin.x,
        y: rects.image.y + rotorigin.y,
        width: rects.image.w,
        degrees: rects.rotation * -1
      }

      // console.log('tileSource ', tileSource)
      return tileSource
    },

    /**
     * retrieves mm positions and dimensions of the image, the media fragment
     * and the page, with the origin at the top left corner of the page.
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    osdRects: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page || !page.uri) {
        return null
      }

      const rects = getOsdRects(page)
      return rects
    },

    /**
     * returns the rotation of the current page in degrees
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageRotation: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page || !page.uri) {
        return 0
      }

      const rotate = page.uri.split('&rotate=')[1]

      if (rotate !== undefined) {
        return parseFloat(rotate.split(',')[0])
      }

      return 0
    },

    /**
     * returns the width and height of the current page in pixels
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageDimensions: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }

      return {
        width: page.width,
        height: page.height,
        mmWidth: page.mmWidth,
        mmHeight: page.mmHeight
      }
    },

    /**
     * returns the width of the current page in mm
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageWidthMm: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }
      return parseFloat(page.mmWidth)
    },

    /**
     * returns the height of the current page in mm
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageHeightMm: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]
      if (!page) {
        return null
      }
      return parseFloat(page.mmHeight)
    },

    /**
     * get x from current page fragment
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageFragmentX: (state, getters) => {
      const obj = getters.currentPageFragmentIdentifier

      if (obj === null) {
        return null
      }
      return parseInt(obj.x)
    },

    /**
     * get y from current page fragment
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageFragmentY: (state, getters) => {
      const obj = getters.currentPageFragmentIdentifier

      if (obj === null) {
        return null
      }
      return parseInt(obj.y)
    },

    /**
     * get w from current page fragment
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageFragmentW: (state, getters) => {
      const obj = getters.currentPageFragmentIdentifier

      if (obj === null) {
        return null
      }
      return parseInt(obj.w)
    },

    /**
     * get h from current page fragment
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageFragmentH: (state, getters) => {
      const obj = getters.currentPageFragmentIdentifier

      if (obj === null) {
        return null
      }
      return parseInt(obj.h)
    },

    /**
     * returns an object with the dimensions of the current page fragment identifier, if any
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentPageFragmentIdentifier: (state, getters) => {
      const dom = getters.documentWithCurrentPage
      const surfaceId = getters.currentSurfaceId

      if (!dom || !surfaceId) {
        return null
      }

      const graphic = dom.querySelector('surface[*|id="' + surfaceId + '"] graphic[type="facsimile"]')

      if (!graphic) {
        return null
      }

      const fragment = graphic.getAttribute('target').split('#xywh=')[1]

      if (!fragment) {
        return null
      }

      const xywh = fragment.split('&rotate=')[0]
      const rotate = fragment.split('&rotate=')[1]

      const obj = {
        x: xywh.split(',')[0],
        y: xywh.split(',')[1],
        w: xywh.split(',')[2],
        h: xywh.split(',')[3]
      }

      if (rotate !== undefined) {
        obj.rotate = rotate.split(',')[0]

        /* if (rotate.split(',').length === 3) {
          obj.rotateX = rotate.split(',')[1]
          obj.rotateY = rotate.split(',')[2]
        } else {
          obj.rotateX = xywh.split(',')[0]
          obj.rotateY = xywh.split(',')[1]
        } */
      } else {
        obj.rotate = 0
        // obj.rotateX = xywh.split(',')[0]
        // obj.rotateY = xywh.split(',')[1]
      }

      return obj
    },

    /**
     * return detailed information about the page fragment identifier
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    /* currentPageFragIdRect: (state, getters) => {
      const dom = getters.documentWithCurrentPage
      const surfaceId = getters.currentSurfaceId

      if (!dom || !surfaceId) {
        return null
      }

      const graphic = dom.querySelector('surface[*|id="' + surfaceId + '"] graphic[type="facsimile"]')

      if (!graphic) {
        return null
      }

      const fragment = graphic.getAttribute('target').split('#')[1]
      const rect = getRectFromFragment(fragment)

      return rect
    }, */

    /**
     * retrieves the writing zones on the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    writingZonesOnCurrentPage: (state, getters) => {
      const genDescPage = getters.genDescForCurrentPage // dom.querySelector('genDesc[corresp="#' + surfaceId + '"]')
      if (!genDescPage) {
        return []
      }
      const genDescWzArr = genDescPage.querySelectorAll('genDesc[class="#geneticOrder_writingZoneLevel"]')

      if (genDescWzArr.length === 0) {
        return []
      }
      const dom = getters.documentWithCurrentPage
      const surfaceId = getters.currentSurfaceId
      const surface = dom.querySelector('surface[*|id="' + surfaceId + '"]')
      const svgDom = getters.svgForCurrentPage
      const pageInfo = getters.currentPageInfo
      const docName = pageInfo.document

      // console.log(genDescPage, genDescWzArr, surface, svgDom)
      const arr = []

      if (!svgDom) {
        return arr
      }

      genDescWzArr.forEach((genDescWz, zi) => {
        const genDescWzId = genDescWz.getAttribute('xml:id')

        const svgGroupWzId = genDescWz.getAttribute('corresp').split('#')[1]

        const zone = surface.querySelector('zone[data="#' + genDescWzId + '"]')
        const x = parseInt(zone.getAttribute('ulx'))
        const y = parseInt(zone.getAttribute('uly'))
        const w = parseInt(zone.getAttribute('lrx')) - x
        const h = parseInt(zone.getAttribute('lry')) - y

        let totalCount = 0

        const genDescWlArr = genDescWz.querySelectorAll('genState[class~="#geneticOrder_writingLayerLevel"]')
        const layers = []
        genDescWlArr.forEach(genDescWl => {
          const svgGroupFullLink = genDescWl.getAttribute('corresp')
          // const svgFileRelativeLink = svgGroupFullLink.split('#')[0]
          const svgGroupId = svgGroupFullLink.split('#')[1]

          const svgGroup = svgDom.querySelector('g[id="' + svgGroupId + '"')
          if (!svgGroup) {
            console.error('svgGroup not found: ' + svgGroupId)
          }
          const shapes = []
          svgGroup.querySelectorAll('path').forEach(path => {
            shapes.push(path.getAttribute('id'))
          })

          const wl = {}
          wl.id = genDescWl.getAttribute('xml:id')
          wl.label = genDescWl.getAttribute('label')
          wl.shapes = shapes
          wl.svgGroupWlId = svgGroupId
          wl.classes = genDescWl.getAttribute('class').split(' ')

          totalCount += shapes.length

          layers.push(wl)
        })

        const wzIndexPadded = String(zi + 1).padStart(2, '0')
        let annotTransFilePath = 'data/sources/' + docName + '/annotatedTranscripts/' + docName + '_p' + surface.getAttribute('n').padStart(3, '0') + '_wz' + wzIndexPadded + '_at.xml'
        const diploTransFilePath = 'data/sources/' + docName + '/diplomaticTranscripts/' + docName + '_p' + surface.getAttribute('n').padStart(3, '0') + '_wz' + wzIndexPadded + '_dt.xml'

        if (getters.availableAnnotatedTranscripts.indexOf(annotTransFilePath) === -1) {
          const atSymlinkTarget = 'data/sources/' + docName + '/annotatedTranscripts/' + docName + '_p' + surface.getAttribute('n').padStart(3, '0') + '_wz' + wzIndexPadded + '_symlink.xml'
          const symlinkDom = getters.documentByPath(atSymlinkTarget)
          if (symlinkDom) {
            const target = symlinkDom.documentElement.getAttribute('target').replace('../../', 'data/sources/')
            if (target) {
              annotTransFilePath = target
            }
          }
        }

        const wz = {}
        wz.id = genDescWzId
        wz.index = zi
        wz.label = genDescWz.getAttribute('label')

        wz.totalCount = totalCount
        wz.annotTrans = annotTransFilePath // null // TODO: path or DOM?
        wz.diploTrans = diploTransFilePath
        wz.xywh = x + ',' + y + ',' + w + ',' + h
        wz.layers = layers
        wz.svgGroupWzId = svgGroupWzId
        // console.log(wz)
        arr.push(wz)
      })

      return arr
    },

    /**
     * helper to retrieve index of writing zon on current page by id
     * @param {*} state
     * @param {*} getters
     * @returns index of wz on current page
     */
    writingZoneIndexOnCurrentPage: (state, getters) => (wzid) => {
      const wzArr = getters.writingZonesOnCurrentPage
      if (!wzid || !wzArr) {
        return null
      }
      const wz = wzArr.find(wz => wz.id === wzid)
      return wz?.index
    },

    /**
     * retrieves all shapes of the current page not currently assigned to a writing zone
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    unassignedShapesOnCurrentPage: (state, getters) => {
      const svg = getters.svgForCurrentPage

      if (!svg) {
        return []
      }

      const shapes = []
      const children = svg.querySelectorAll('g[class="unassigned"] path')
      children.forEach(elem => {
        if (elem.localName === 'path') {
          shapes.push(elem.id)
        }
      })

      return shapes
    },

    /**
     * retrieves the rastrums on the current page
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    rastrumsOnCurrentPage: (state, getters) => {
      const pageIndex = getters.currentPageZeroBased
      const path = getters.filepath
      const pages = getters.documentPagesForSidebars(path)

      const page = pages[pageIndex]

      if (!page) {
        return []
      }

      const docName = page.document
      const docPath = getters.documentPathByName(docName)
      const dom = getters.documentByPath(docPath)
      if (!dom) {
        console.warn(`no rastrums for "${docPath}"!`)
        return []
      }
      const surfaceId = getters.currentSurfaceId
      const surface = dom.querySelector('surface[*|id="' + surfaceId + '"]')

      const layoutId = surface.getAttribute('decls')?.substring(1)

      if (!layoutId) {
        return []
      }

      const layout = [...dom.querySelectorAll('layout')].find(layout => layout.getAttribute('xml:id') === layoutId)
      if (!layout) {
        return []
      }
      const arr = []
      layout.querySelectorAll('rastrum').forEach(rastrum => {
        // arr.push(rastrum)
        // console.log('\n\nrastrum:')
        // console.log(rastrum)

        const mm = {
          x: parseFloat(rastrum.getAttribute('system.leftmar')),
          y: parseFloat(rastrum.getAttribute('system.topmar')),
          w: parseFloat(rastrum.getAttribute('width')),
          h: parseFloat(rastrum.getAttribute('system.height')),
          rotate: rastrum.hasAttribute('rotate') ? parseFloat(rastrum.getAttribute('rotate')) : 0
        }

        // console.log('rastrum by mm:', mm)
        const xywh = convertRectUnits(dom, surfaceId, mm, 'mm2px', getters)
        // console.log(xywh)

        arr.push({ id: rastrum.getAttribute('xml:id'), ...mm, px: { ...xywh } })
      })

      arr.sort((a, b) => {
        if (a.y < b.y) {
          return -1
        }
        if (a.y > b.y) {
          return 1
        }
        return 0
      })

      return arr
    },

    /**
     * retrieve preview image for current writing zone
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentWzImageUri: (state, getters) => {
      const wzId = getters.activeWritingZone
      if (!wzId) {
        return null
      }
      const wzDetails = getters.writingZonesOnCurrentPage?.find(wz => wz.id === wzId)
      if (!wzDetails) {
        return null
      }
      const pageDetails = getters.currentPageDetails
      if (!pageDetails) {
        return null
      }

      const baseUri = pageDetails.uri.split('#')[0] + '/'
      const xywh = wzDetails.xywh
      const size = '/1000,/0/default.jpg'

      return baseUri + xywh + size
    },

    /**
     * retrieve active annotated transcription
     * @param  {[type]} state                 [description]
     * @param  {[type]} getters               [description]
     * @return {[type]}         [description]
     */
    currentWritingZoneObject: (state, getters) => {
      const wzId = getters.activeWritingZone
      if (!wzId) {
        return null
      }
      const wzDetails = getters.writingZonesOnCurrentPage?.find(wz => wz.id === wzId)
      if (!wzDetails) {
        return null
      }
      return wzDetails
    },

    /**
     * gets an MEI file representing the empty page with rastrums
     * @param {*} state //
     * @param {*} getters //
     * @returns //
     */
    emptyPageWithRastrums: async (state, getters) => {
      const ep = await getEmptyPage(getters.documentWithCurrentPage, getters.currentSurfaceId)
      if (!ep) {
        return null
      }

      // Use thulemeier to render the SVG for the empty page background
      const svg = await render(ep, { mode: 'emptyPage' })
      return svg
    },

    /**
     * gets an array with all diplomatic transcripts for the current page, including the MEI code
     * to render diplomatically, and positional information
     * @param {*} state
     * @param {*} getters
     */
    diplomaticTranscriptsOnCurrentPage: async (state, getters) => {
      const allWz = getters.writingZonesOnCurrentPage
      const arr = []

      const sourceDom = getters.documentWithCurrentPage
      // const surface = getters.currentSurfaceId
      // const osdRects = getters.osdRects
      // const currentPageInfo = getters.currentPageInfo

      allWz.forEach(async wzDetails => {
        if (getters.availableDiplomaticTranscripts.indexOf(wzDetails.diploTrans) !== -1) {
          const dtDom = getters.documentByPath(wzDetails.diploTrans)
          const dt = prepareDtForRendering({ sourceDom, dtDom })
          // console.log('816: should be able to retrieve dt for', wzDetails.diploTrans, dtDom, sourceDom, dt)
          if (dt !== null) {
            arr.push({ dt, wzDetails })
          }
        }
      })
      return arr
    },

    /**
     * returns an array of paths of all available diplomatic transcripts for the current page
     * @param {*} state
     * @param {*} getters
     */
    renderableDiplomaticTranscriptsOnCurrentPage: async (state, getters) => {
      const allWz = getters.writingZonesOnCurrentPage
      const arr = []

      allWz.forEach(async wzDetails => {
        const dtPath = wzDetails.diploTrans
        const available = getters.availableDiplomaticTranscripts.indexOf(dtPath) !== -1

        if (available) {
          const dtDoc = getters.documentByPath(wzDetails.diploTrans)
          if (dtDoc) {
            arr.push(wzDetails.diploTrans)
          }
        }
      })

      return arr
    },

    /**
     * getter for the XML code for the current page
     * @param  {Object} state store
     * @return {string} MEI serialized to string
     */
    xmlSnippet: (state, getters) => ({ filePath, id }) => {
      if (!filePath || !id) {
        return 'error 1'
      }

      const origdoc = getters.documentByPath(filePath)
      if (!origdoc) {
        console.error(`'${filePath}' not found!`)
        return ''
      }
      // console.log(origdoc.querySelector('#' + id))
      // const doc = getters.diplomaticTranscriptForCurrentWz.cloneNode(true)
      const doc = origdoc.cloneNode(true)
      if (!doc) {
        return 'error 2'
      }

      if (!state.isWellformed) {
        return state.temporaryXMLCode
      }

      // console.log('------\nid: ' + id)
      // console.log([...doc.querySelectorAll('layer')])

      const allElems = doc.querySelectorAll('mdiv *')
      // console.log([...allElems])
      // elements outside of mdiv (e.g. in the meiHead of a source file) are found by a search of the whole document
      const elem = [...allElems].find(elem => elem.getAttribute('xml:id') === id) ||
        [...doc.getElementsByTagName('*')].find(elem => elem.getAttribute('xml:id') === id)

      // const elem = doc.querySelector('*[*|id="' + id + '"]')

      if (!elem) {
        console.log('found doc:\n', doc, 'id: ', id, 'allElems:\n', allElems)
        return 'Error 3: element not found!'
      }

      // console.log('found elem:\n', elem)

      return serializer.serializeToString(elem)
    },

    /**
     * the annotations of a writing zone. @plist of an annotation may list several transcripts, each
     * of them the AT or the DT of a writing zone.
     * @param {*} state
     * @param {*} getters
     * @returns a function returning an array of { path, links }, where links tells if the AT, the DT or both are referenced
     */
    annotationsForWz: (state, getters) => (wz) => {
      if (!wz) {
        return []
      }
      const targets = { at: wz.annotTrans, dt: wz.diploTrans }
      return getters.availableAnnotations.flatMap(path => {
        const plist = getters.documentByPath(path)?.documentElement.getAttribute('plist')
        const refs = plist ? plistTargets(path, plist) : []
        const links = Object.keys(targets).filter(kind => refs.includes(targets[kind]))
        return links.length ? [{ path, links }] : []
      })
    },

    /**
     * the annotation of the current writing zone (the first one, in case of several), if any
     * @param {*} state
     * @param {*} getters
     * @returns { path, links } or null
     */
    currentWzAnnotation: (state, getters) => {
      return getters.annotationsForWz(getters.currentWritingZoneObject)[0] || null
    },

    /**
     * the page feature (plateNum or annot with its zone) active in the XML editor, if any
     * @param {*} state
     * @param {*} getters
     * @returns { elem, zone } or null
     */
    activePageFeature: (state, getters) => {
      return findPageFeature(getters.documentByPath(getters.activeXmlFilePath), getters.activeDiploTransElementId)
    },

    /**
     * path of the file containing the element that is active in the XML editor of the DiploTab:
     * the DT of the current writing zone, or the source file for elements like <plateNum>
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    activeXmlFilePath: (state, getters) => {
      const dtPath = getters.currentWritingZoneObject?.diploTrans
      const id = getters.activeDiploTransElementId
      const contains = doc => !!doc && [...doc.getElementsByTagName('*')].some(elem => elem.getAttribute('xml:id') === id)
      if (!id || contains(getters.documentByPath(dtPath))) {
        return dtPath
      }
      const sourcePath = getters.documentPathByName(getters.currentPageInfo?.document)
      return contains(getters.documentByPath(sourcePath)) ? sourcePath : dtPath
    },

    /**
     * retrieves the element currently activated in the XML editor of DiploTab
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    activeDiploTransElement: (state, getters) => {
      const filePath = getters.currentWritingZoneObject?.diploTrans
      const elemId = getters.activeDiploTransElementId

      if (!filePath || !elemId) {
        return null
      }

      const doc = getters.documentByPath(filePath)
      if (!doc) {
        return null
      }
      const allElems = doc.querySelectorAll('mdiv *')
      const elem = [...allElems].find(elem => elem.getAttribute('xml:id') === elemId)
      // const elem = doc.querySelector('*[*|id="' + elemId + '"]')
      console.log(752, 'activeDiploTransElement', filePath, elemId, elem)
      return elem
    },

    /**
     * retrieves the name of the element currently activated in the XML editor of DiploTab
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    activeDiploTransElementName: (state, getters) => {
      const elem = getters.activeDiploTransElement

      if (!elem) {
        return null
      }

      return elem.localName
    },

    /**
     * retrieves the attribute value of the element currently
     * activated in the XML editor of DiploTab
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    activeDiploTransElementAttValue: (state, getters) => (attName) => {
      // const attName = 'x'
      const filePath = getters.currentWritingZoneObject?.diploTrans
      const elemId = getters.activeDiploTransElementId
      if (!filePath || !elemId) {
        return null
      }

      const doc = getters.documentByPath(filePath)
      if (!doc) {
        return null
      }
      const elem = doc.querySelector('*[*|id="' + elemId + '"]')

      if (!elem) {
        return null
      }

      if (!elem.hasAttribute(attName)) {
        return null
      }

      return elem.getAttribute(attName)
    },

    /**
     * bezier control points of the element currently
     * activated in the XML editor of DiploTab
     * (if it has a bezier attribute)
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    activeDiploTransElementBezier: (state, getters) => {
      const filePath = getters.currentWritingZoneObject?.diploTrans
      const elemId = getters.activeDiploTransElementId
      if (!filePath || !elemId) {
        return null
      }

      const doc = getters.documentByPath(filePath)
      if (!doc) {
        return null
      }
      const elem = doc.querySelector('*[*|id="' + elemId + '"]')

      if (!elem) {
        return null
      }

      if (!elem.hasAttribute('bezier')) {
        return null
      }

      const bezier = elem.getAttribute('bezier')
      const bezierArr = bezier.split(' ').map(c => parseFloat(c))
      return bezierArr
    },

    /**
     * returns a list of all SVG paths referenced by the current diplomatic transcript
     * @param {*} state
     * @param {*} getters
     * @returns
     */
    activeDiploTransUsedShapes: (state, getters) => {
      const filePath = getters.currentWritingZoneObject?.diploTrans
      if (!filePath) {
        return []
      }

      const doc = getters.documentByPath(filePath)
      if (!doc) {
        return []
      }

      const arr = []
      doc.querySelectorAll('*[facs]').forEach(elem => {
        const shapes = elem.getAttribute('facs').trim().replace(/\s+/g, ' ').split(' ')
        shapes.forEach(uri => {
          arr.push(uri.split('#')[1])
        })
      })
      return arr
    },

    /**
     * Return affected Staves/Rastrums for current writing zone.
     * @param {*} state
     * @param {*} getters
     */
    activeDiploTransAffectedStaves: (state, getters) => {
      const currentWritingZoneObject = getters.currentWritingZoneObject
      const rastrums = getters.rastrumsOnCurrentPage

      // console.log('\n\ngot this:')
      // console.log('currentWritingZoneObject', currentWritingZoneObject)
      // console.log('rastrums', rastrums)
      const [x, y, w, h] = currentWritingZoneObject?.xywh?.split(',').map(c => +c) || [0, 0, 0, 0]
      const wzBox = { left: x, top: y, right: (x + w), bottom: (y + h) }

      if (w === 0 || h === 0) {
        console.warn('width/height = 0 !!!', currentWritingZoneObject)
      }

      const affectedStaves = []
      rastrums.forEach((rastrum, i) => {
        const rastrumBox = {
          left: parseInt(rastrum.px.x),
          top: parseInt(rastrum.px.y),
          right: (parseInt(rastrum.px.x) + parseInt(rastrum.px.w)),
          bottom: (parseInt(rastrum.px.y) + parseInt(rastrum.px.h))
        }
        if (wzBox.top <= rastrumBox.top &&
           wzBox.bottom >= rastrumBox.bottom &&
           wzBox.left <= rastrumBox.right &&
           wzBox.right >= rastrumBox.left) {
          affectedStaves.push({ n: i + 1, rastrum })
        }
      })

      return affectedStaves
    },

    systemNumbersByDtSystem: (state, getters) => (sysId, sourceDocPath, dtDocPath) => {
      if (!sysId || !sourceDocPath || !dtDocPath) {
        // console.log(843, 'no sysId or sourceDocPath or dtDocPath', sysId, sourceDocPath, dtDocPath)
        return []
      }
      const sourceDoc = getters.documentByPath(sourceDocPath)
      const dtDoc = getters.documentByPath(dtDocPath)

      if (!sourceDoc) {
        // console.log(843, 'document at sourceDocPath not yet loaded: ' + sourceDocPath)
        return []
      }
      if (!dtDoc) {
        // console.log(843, 'document at dtDocPath not yet loaded: ' + dtDocPath)
        return []
      }
      const bwSystem = dtDoc.querySelector('*[*|id="' + sysId + '"]')
      if (!bwSystem) {
        // console.log(843, 'bwSystem not found for ' + sysId)
        return []
      }
      const rastrumIds = []
      bwSystem.querySelectorAll('*|staffDef').forEach(staffDef => {
        rastrumIds.push(staffDef.getAttribute('decls').split('#')[1])
      })
      if (rastrumIds.length === 0) {
        // console.log(843, 'no rastrumIds found for ' + sysId)
        return []
      }

      const rastrums = []
      rastrumIds.forEach(rastrumId => {
        const rastrum = sourceDoc.querySelector('rastrum[*|id="' + rastrumId + '"]')

        // gets a one-based position
        const getPos = (node) => {
          let count = 1
          let sibling = node.previousElementSibling

          while (sibling) {
            if (sibling.localName === 'rastrum') {
              count++
            }
            sibling = sibling.previousElementSibling
          }

          return count
        }
        const pos = getPos(rastrum)

        const w = parseFloat(rastrum.getAttribute('width'))
        const h = parseFloat(rastrum.getAttribute('system.height'))
        const x = parseFloat(rastrum.getAttribute('system.leftmar'))
        const y = parseFloat(rastrum.getAttribute('system.topmar'))

        const layoutId = rastrum.closest('layout').getAttribute('xml:id')
        const surfaceId = sourceDoc.querySelector('surface[decls="#' + layoutId + '"]').getAttribute('xml:id')

        const allFolia = sourceDoc.querySelectorAll('foliaDesc *')
        const match = '#' + surfaceId
        const folium = [...allFolia].find(folium =>
          folium.getAttribute('outer.recto') === match ||
          folium.getAttribute('inner.verso') === match ||
          folium.getAttribute('inner.recto') === match ||
          folium.getAttribute('outer.verso') === match ||
          folium.getAttribute('recto') === match ||
          folium.getAttribute('verso') === match)

        const foliumWidth = parseFloat(folium.getAttribute('width'))
        const foliumHeight = parseFloat(folium.getAttribute('height'))

        const ratio = parseFloat((foliumWidth / foliumHeight).toFixed(2))
        const sysX = parseFloat((x / foliumWidth).toFixed(2))
        const sysY = parseFloat((y / foliumHeight).toFixed(2))
        const sysW = parseFloat((w / foliumWidth).toFixed(2))
        const sysH = parseFloat((h / foliumHeight).toFixed(2))

        const r = { pos, ratio, x: sysX, y: sysY, w: sysW, h: sysH }

        if (rastrum) {
          rastrums.push(r)
        }
      })
      // console.log(843, 'rastrums for sysId: ' + sysId, rastrums)
      return rastrums
    },
    get_DTelement_unclear: (state, getters) => (elemId) => {
      const filePath = getters.currentWritingZoneObject?.diploTrans
      if (!filePath || !elemId) {
        return null
      }

      const doc = getters.documentByPath(filePath)
      if (!doc) {
        return null
      }
      const elem = doc.querySelector('*[*|id="' + elemId + '"]')
      if (!elem) {
        return null
      }

      const unclear = elem.parentElement?.localName === 'unclear' ? elem.parentElement : null
      return unclear
    }
  }
}

export default dataModule
