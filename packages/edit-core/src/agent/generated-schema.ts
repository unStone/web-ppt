export const agentToolSchema = {
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$ref": "#/definitions/AgentToolInputMap",
  "definitions": {
    "AgentToolInputMap": {
      "type": "object",
      "properties": {
        "describe": {
          "$ref": "#/definitions/AgentDescribeInput"
        },
        "element": {
          "$ref": "#/definitions/AgentElementInput"
        },
        "lint": {
          "$ref": "#/definitions/AgentLintInput"
        },
        "render": {
          "$ref": "#/definitions/AgentRenderInput"
        },
        "edit": {
          "$ref": "#/definitions/AgentEditInput"
        },
        "undo": {
          "$ref": "#/definitions/AgentEmptyInput"
        },
        "redo": {
          "$ref": "#/definitions/AgentEmptyInput"
        },
        "save": {
          "$ref": "#/definitions/AgentEmptyInput"
        }
      },
      "additionalProperties": false,
      "description": "每个属性是一种工具；校验时只提交当前工具对应的单属性对象。"
    },
    "AgentDescribeInput": {
      "type": "object",
      "properties": {
        "maxChars": {
          "type": "number"
        }
      },
      "additionalProperties": false
    },
    "AgentElementInput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "query": {
          "$ref": "#/definitions/AgentElementQuery"
        },
        "range": {
          "$ref": "#/definitions/TextRange"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        }
      },
      "required": [
        "id",
        "query"
      ],
      "additionalProperties": false
    },
    "AgentElementQuery": {
      "type": "string",
      "enum": [
        "describe",
        "fill",
        "stroke",
        "effects",
        "crop",
        "link",
        "run",
        "paragraph",
        "body"
      ]
    },
    "TextRange": {
      "type": "object",
      "properties": {
        "from": {
          "$ref": "#/definitions/TextPosition"
        },
        "to": {
          "$ref": "#/definitions/TextPosition"
        }
      },
      "required": [
        "from",
        "to"
      ],
      "additionalProperties": false
    },
    "TextPosition": {
      "type": "object",
      "properties": {
        "p": {
          "type": "number"
        },
        "r": {
          "type": "number"
        },
        "off": {
          "type": "number"
        }
      },
      "required": [
        "p",
        "r",
        "off"
      ],
      "additionalProperties": false
    },
    "TableCellAddress": {
      "type": "object",
      "properties": {
        "r": {
          "type": "number"
        },
        "c": {
          "type": "number"
        }
      },
      "required": [
        "r",
        "c"
      ],
      "additionalProperties": false
    },
    "AgentLintInput": {
      "type": "object",
      "properties": {
        "checks": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/LayoutCheck"
          }
        },
        "canvasColor": {
          "type": "string"
        },
        "overlapRatio": {
          "type": "number"
        },
        "imageDeviation": {
          "type": "number"
        },
        "tolerancePx": {
          "type": "number"
        },
        "maxIssues": {
          "type": "number"
        }
      },
      "additionalProperties": false
    },
    "LayoutCheck": {
      "type": "string",
      "enum": [
        "text-overflow",
        "element-overlap",
        "off-canvas",
        "low-contrast",
        "missing-font",
        "placeholder-prompt-left",
        "image-distorted"
      ]
    },
    "AgentRenderInput": {
      "type": "object",
      "properties": {
        "slideNumber": {
          "type": "number"
        },
        "format": {
          "type": "string",
          "enum": [
            "svg",
            "png"
          ]
        },
        "scale": {
          "type": "number"
        }
      },
      "required": [
        "slideNumber",
        "format"
      ],
      "additionalProperties": false
    },
    "AgentEditInput": {
      "type": "object",
      "properties": {
        "commands": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/AgentCommand"
          },
          "minItems": 1
        },
        "lint": {
          "$ref": "#/definitions/AgentLintInput"
        }
      },
      "required": [
        "commands"
      ],
      "additionalProperties": false
    },
    "AgentCommand": {
      "anyOf": [
        {
          "$ref": "#/definitions/SetXfrmCommand"
        },
        {
          "$ref": "#/definitions/SetFlipCommand"
        },
        {
          "$ref": "#/definitions/RemoveElementCommand"
        },
        {
          "$ref": "#/definitions/SetZCommand"
        },
        {
          "$ref": "#/definitions/SetNameCommand"
        },
        {
          "$ref": "#/definitions/SetAltTextCommand"
        },
        {
          "$ref": "#/definitions/ExtensionCommand"
        },
        {
          "$ref": "#/definitions/SetLockedCommand"
        },
        {
          "$ref": "#/definitions/SetElementHiddenCommand"
        },
        {
          "$ref": "#/definitions/ApplyFormatCommand"
        },
        {
          "$ref": "#/definitions/ReplaceTextCommand"
        },
        {
          "$ref": "#/definitions/AlignElementsCommand"
        },
        {
          "$ref": "#/definitions/DistributeElementsCommand"
        },
        {
          "$ref": "#/definitions/GroupCommand"
        },
        {
          "$ref": "#/definitions/UngroupCommand"
        },
        {
          "$ref": "#/definitions/PasteElementsCommand"
        },
        {
          "$ref": "#/definitions/AddShapeCommand"
        },
        {
          "$ref": "#/definitions/SetCropCommand"
        },
        {
          "$ref": "#/definitions/SetGeometryCommand"
        },
        {
          "$ref": "#/definitions/ConvertToCustomGeometryCommand"
        },
        {
          "$ref": "#/definitions/SetPresetCommand"
        },
        {
          "$ref": "#/definitions/SetAdjCommand"
        },
        {
          "$ref": "#/definitions/AddTableCommand"
        },
        {
          "$ref": "#/definitions/AddSlideCommand"
        },
        {
          "$ref": "#/definitions/MoveSlideCommand"
        },
        {
          "$ref": "#/definitions/RemoveSlideCommand"
        },
        {
          "$ref": "#/definitions/DuplicateSlideCommand"
        },
        {
          "$ref": "#/definitions/EditTextCommand"
        },
        {
          "$ref": "#/definitions/SetRunPropsCommand"
        },
        {
          "$ref": "#/definitions/ClearFormatCommand"
        },
        {
          "$ref": "#/definitions/SetParaPropsCommand"
        },
        {
          "$ref": "#/definitions/AddSectionCommand"
        },
        {
          "$ref": "#/definitions/RenameSectionCommand"
        },
        {
          "$ref": "#/definitions/MoveSectionCommand"
        },
        {
          "$ref": "#/definitions/RemoveSectionCommand"
        },
        {
          "$ref": "#/definitions/SetSlideSizeCommand"
        },
        {
          "$ref": "#/definitions/FitTextShapeCommand"
        },
        {
          "$ref": "#/definitions/SetBodyPropsCommand"
        },
        {
          "$ref": "#/definitions/InsertRowCommand"
        },
        {
          "$ref": "#/definitions/InsertColumnCommand"
        },
        {
          "$ref": "#/definitions/RemoveRowCommand"
        },
        {
          "$ref": "#/definitions/RemoveColumnCommand"
        },
        {
          "$ref": "#/definitions/SetRowHeightCommand"
        },
        {
          "$ref": "#/definitions/SetColumnWidthCommand"
        },
        {
          "$ref": "#/definitions/MergeCellsCommand"
        },
        {
          "$ref": "#/definitions/SplitCellCommand"
        },
        {
          "$ref": "#/definitions/SetCellPropsCommand"
        },
        {
          "$ref": "#/definitions/SetFillCommand"
        },
        {
          "$ref": "#/definitions/SetStrokeCommand"
        },
        {
          "$ref": "#/definitions/SetEffectsCommand"
        },
        {
          "$ref": "#/definitions/SetLinkCommand"
        },
        {
          "$ref": "#/definitions/SetBackgroundCommand"
        },
        {
          "$ref": "#/definitions/SetBackgroundCropCommand"
        },
        {
          "$ref": "#/definitions/SetHiddenCommand"
        },
        {
          "$ref": "#/definitions/SetTransitionCommand"
        },
        {
          "$ref": "#/definitions/SetAnimationsCommand"
        },
        {
          "$ref": "#/definitions/SetLayoutCommand"
        },
        {
          "$ref": "#/definitions/SetNotesCommand"
        },
        {
          "$ref": "#/definitions/SetTableStyleCommand"
        },
        {
          "$ref": "#/definitions/SetThemeCommand"
        },
        {
          "$ref": "#/definitions/SetMasterTextStyleCommand"
        },
        {
          "$ref": "#/definitions/SetEmbeddedFontCommand"
        },
        {
          "$ref": "#/definitions/RemoveEmbeddedFontCommand"
        },
        {
          "$ref": "#/definitions/AddImageCommand"
        },
        {
          "$ref": "#/definitions/ReplaceImageCommand"
        },
        {
          "$ref": "#/definitions/SetBackgroundImageCommand"
        }
      ],
      "description": "与 Editor 命令一一对应；图片字节在 JSON 传输中使用 Base64。"
    },
    "SetXfrmCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetXfrm"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        },
        "rot": {
          "type": "number"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "ElementId": {
      "type": "string"
    },
    "SetFlipCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetFlip"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "h": {
          "type": "boolean"
        },
        "v": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "RemoveElementCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RemoveElement"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "SetZCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetZ"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "to": {
          "$ref": "#/definitions/ElementLayerTarget"
        }
      },
      "required": [
        "type",
        "id",
        "to"
      ],
      "additionalProperties": false
    },
    "ElementLayerTarget": {
      "type": "string",
      "enum": [
        "front",
        "back",
        "forward",
        "backward"
      ]
    },
    "SetNameCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetName"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "name": {
          "type": [
            "string",
            "null"
          ],
          "description": "null 删除本次会话的名称覆盖并恢复来源 cNvPr@name。"
        }
      },
      "required": [
        "type",
        "id",
        "name"
      ],
      "additionalProperties": false
    },
    "SetAltTextCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetAltText"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "title": {
          "type": [
            "string",
            "null"
          ],
          "description": "null 单独恢复该字段的来源属性。"
        },
        "descr": {
          "type": [
            "string",
            "null"
          ]
        }
      },
      "required": [
        "type",
        "id",
        "title",
        "descr"
      ],
      "additionalProperties": false
    },
    "ExtensionCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "Extension"
        },
        "namespace": {
          "type": "string"
        },
        "scope": {
          "type": "string",
          "enum": [
            "element",
            "slide"
          ]
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "payload": {}
      },
      "required": [
        "type",
        "namespace",
        "id",
        "payload"
      ],
      "additionalProperties": false,
      "description": "子路径只用纯数据命令接入主历史；payload 的语义由已加载命名空间校验。"
    },
    "SetLockedCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetLocked"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "locked": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "id",
        "locked"
      ],
      "additionalProperties": false
    },
    "SetElementHiddenCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetElementHidden"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "hidden": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "id",
        "hidden"
      ],
      "additionalProperties": false
    },
    "ApplyFormatCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "ApplyFormat"
        },
        "from": {
          "$ref": "#/definitions/ElementId"
        },
        "to": {
          "$ref": "#/definitions/ElementId"
        },
        "mask": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/FormatMaskField"
          }
        },
        "fromCell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "toCell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "fromRange": {
          "$ref": "#/definitions/TextRange",
          "description": "省略表示整个来源文本体；只对 run/paragraph 生效。"
        },
        "toRange": {
          "$ref": "#/definitions/TextRange",
          "description": "省略表示整个目标文本体；只对 run/paragraph 生效。"
        }
      },
      "required": [
        "type",
        "from",
        "to",
        "mask"
      ],
      "additionalProperties": false
    },
    "FormatMaskField": {
      "type": "string",
      "enum": [
        "fill",
        "stroke",
        "effects",
        "run",
        "paragraph",
        "body"
      ]
    },
    "ReplaceTextCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "ReplaceText"
        },
        "scope": {
          "$ref": "#/definitions/ReplaceTextScope"
        },
        "from": {
          "type": "string"
        },
        "to": {
          "type": "string"
        },
        "matchCase": {
          "type": "boolean"
        },
        "wholeWord": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "scope",
        "from",
        "to"
      ],
      "additionalProperties": false
    },
    "ReplaceTextScope": {
      "anyOf": [
        {
          "$ref": "#/definitions/TextSearchScope"
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "match"
            },
            "match": {
              "$ref": "#/definitions/TextSearchTarget"
            }
          },
          "required": [
            "kind",
            "match"
          ],
          "additionalProperties": false
        }
      ]
    },
    "TextSearchScope": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "document"
            }
          },
          "required": [
            "kind"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "slide"
            },
            "slideId": {
              "$ref": "#/definitions/SlideId"
            }
          },
          "required": [
            "kind",
            "slideId"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "slides"
            },
            "slideIds": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/SlideId"
              }
            }
          },
          "required": [
            "kind",
            "slideIds"
          ],
          "additionalProperties": false
        }
      ]
    },
    "SlideId": {
      "type": "string"
    },
    "TextSearchTarget": {
      "type": "object",
      "properties": {
        "slideId": {
          "$ref": "#/definitions/SlideId"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "range": {
          "$ref": "#/definitions/TextRange"
        }
      },
      "required": [
        "slideId",
        "id",
        "range"
      ],
      "additionalProperties": false
    },
    "AlignElementsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "AlignElements"
        },
        "ids": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ElementId"
          }
        },
        "edge": {
          "$ref": "#/definitions/AlignEdge"
        }
      },
      "required": [
        "type",
        "ids",
        "edge"
      ],
      "additionalProperties": false
    },
    "AlignEdge": {
      "type": "string",
      "enum": [
        "left",
        "center",
        "right",
        "top",
        "middle",
        "bottom"
      ]
    },
    "DistributeElementsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "DistributeElements"
        },
        "ids": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ElementId"
          }
        },
        "axis": {
          "type": "string",
          "enum": [
            "horizontal",
            "vertical"
          ]
        }
      },
      "required": [
        "type",
        "ids",
        "axis"
      ],
      "additionalProperties": false
    },
    "GroupCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "Group"
        },
        "ids": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ElementId"
          }
        }
      },
      "required": [
        "type",
        "ids"
      ],
      "additionalProperties": false
    },
    "UngroupCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "Ungroup"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "PasteElementsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "PasteElements"
        },
        "payload": {
          "$ref": "#/definitions/ElementClipboardPayload"
        },
        "at": {
          "type": "object",
          "properties": {
            "parentId": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SlideId"
                },
                {
                  "$ref": "#/definitions/ElementId"
                }
              ]
            },
            "x": {
              "type": "number"
            },
            "y": {
              "type": "number"
            }
          },
          "required": [
            "parentId",
            "x",
            "y"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "type",
        "payload",
        "at"
      ],
      "additionalProperties": false
    },
    "ElementClipboardPayload": {
      "type": "object",
      "properties": {
        "fonts": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/SetEmbeddedFontCommand"
          }
        },
        "format": {
          "type": "string",
          "const": "web-ppt-elements"
        },
        "version": {
          "type": "number",
          "const": 1
        },
        "source": {
          "type": "object",
          "properties": {
            "width": {
              "type": "number"
            },
            "height": {
              "type": "number"
            },
            "copyBatchId": {
              "type": "string"
            }
          },
          "required": [
            "width",
            "height",
            "copyBatchId"
          ],
          "additionalProperties": false
        },
        "bounds": {
          "type": "object",
          "properties": {
            "left": {
              "type": "number"
            },
            "top": {
              "type": "number"
            }
          },
          "required": [
            "left",
            "top"
          ],
          "additionalProperties": false
        },
        "roots": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "records": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/definitions/ClipboardElementRecord"
          }
        },
        "ooxml": {
          "type": "object",
          "properties": {
            "roots": {
              "type": "object",
              "additionalProperties": {
                "$ref": "#/definitions/ClipboardXmlRoot"
              }
            }
          },
          "required": [
            "roots"
          ],
          "additionalProperties": false
        },
        "resources": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ClipboardResource"
          }
        }
      },
      "required": [
        "format",
        "version",
        "source",
        "bounds",
        "roots",
        "records",
        "ooxml",
        "resources"
      ],
      "additionalProperties": false
    },
    "SetEmbeddedFontCommand": {
      "type": "object",
      "properties": {
        "subset": {
          "type": "boolean"
        },
        "type": {
          "type": "string",
          "const": "SetEmbeddedFont"
        },
        "family": {
          "type": "string"
        },
        "styles": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "bold": {
                "type": "boolean"
              },
              "italic": {
                "type": "boolean"
              }
            },
            "required": [
              "bold",
              "italic"
            ],
            "additionalProperties": false
          },
          "description": "本条目覆盖的样式槽；至少一个"
        },
        "bytes": {
          "type": "string",
          "description": "base64 编码的 sfnt 字节（还原后的 TTF / OTF）"
        },
        "mime": {
          "type": "string",
          "enum": [
            "font/ttf",
            "font/otf"
          ]
        }
      },
      "required": [
        "type",
        "family",
        "styles",
        "bytes",
        "mime"
      ],
      "additionalProperties": false
    },
    "ClipboardElementRecord": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "parent": {
          "type": [
            "string",
            "null"
          ]
        },
        "src": {
          "$ref": "#/definitions/SlideElement"
        },
        "meta": {
          "$ref": "#/definitions/ElementClipboardRecordMeta"
        },
        "children": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      },
      "required": [
        "id",
        "parent",
        "src",
        "meta",
        "children"
      ],
      "additionalProperties": false
    },
    "SlideElement": {
      "anyOf": [
        {
          "$ref": "#/definitions/ShapeElement"
        },
        {
          "$ref": "#/definitions/ImageElement"
        },
        {
          "$ref": "#/definitions/GroupElement"
        },
        {
          "$ref": "#/definitions/TableElement"
        },
        {
          "$ref": "#/definitions/UnsupportedElement"
        }
      ]
    },
    "ShapeElement": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        },
        "rot": {
          "type": "number"
        },
        "flipH": {
          "type": "boolean"
        },
        "flipV": {
          "type": "boolean"
        },
        "effects": {
          "$ref": "#/definitions/Effects"
        },
        "link": {
          "type": "string",
          "description": "超链接目标（外部 URL 或 slide:<index>）"
        },
        "name": {
          "type": "string",
          "description": "无障碍/调试用名称"
        },
        "id": {
          "type": "number",
          "description": "形状 id（来自 cNvPr@id），动画以此定位目标"
        },
        "editInfo": {
          "$ref": "#/definitions/ElementEditInfo",
          "description": "仅 `parse(..., { edit: true })` 时存在，不参与渲染"
        },
        "scene3d": {
          "$ref": "#/definitions/Shape3D",
          "description": "立体效果"
        },
        "kind": {
          "type": "string",
          "const": "shape"
        },
        "path": {
          "type": [
            "string",
            "null"
          ],
          "description": "SVG path d（局部坐标 0,0-w,h）；null 表示纯文本框，无可见几何"
        },
        "fill": {
          "anyOf": [
            {
              "$ref": "#/definitions/Fill"
            },
            {
              "type": "null"
            }
          ]
        },
        "stroke": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "null"
            }
          ]
        },
        "text": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextBody"
            },
            {
              "type": "null"
            }
          ]
        },
        "openGeom": {
          "type": "boolean",
          "description": "开放路径：只描边不填充"
        },
        "subPaths": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ShapeSubPath"
          },
          "description": "多 <a:path> 存在异构 fill/stroke 时的分层路径；缺省表示整条 path 统一应用 fill/stroke。"
        },
        "textRect": {
          "$ref": "#/definitions/TextRect",
          "description": "几何非满框时的文本容器区域；缺省表示整个元素框 (0, 0, w, h)。"
        }
      },
      "required": [
        "fill",
        "flipH",
        "flipV",
        "h",
        "kind",
        "path",
        "rot",
        "stroke",
        "text",
        "w",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "Effects": {
      "type": "object",
      "properties": {
        "shadow": {
          "type": "object",
          "properties": {
            "dx": {
              "type": "number"
            },
            "dy": {
              "type": "number"
            },
            "blur": {
              "type": "number"
            },
            "color": {
              "type": "string"
            },
            "inner": {
              "type": "boolean",
              "description": "内阴影"
            }
          },
          "required": [
            "dx",
            "dy",
            "blur",
            "color"
          ],
          "additionalProperties": false
        },
        "glow": {
          "type": "object",
          "properties": {
            "radius": {
              "type": "number"
            },
            "color": {
              "type": "string"
            }
          },
          "required": [
            "radius",
            "color"
          ],
          "additionalProperties": false
        },
        "softEdge": {
          "type": "number"
        },
        "reflection": {
          "type": "object",
          "properties": {
            "alpha": {
              "type": "number"
            },
            "size": {
              "type": "number"
            },
            "distance": {
              "type": "number"
            }
          },
          "required": [
            "alpha",
            "size",
            "distance"
          ],
          "additionalProperties": false
        }
      },
      "additionalProperties": false
    },
    "ElementEditInfo": {
      "type": "object",
      "properties": {
        "origin": {
          "type": "object",
          "properties": {
            "part": {
              "type": "string"
            },
            "spid": {
              "type": "number"
            }
          },
          "required": [
            "part",
            "spid"
          ],
          "additionalProperties": false,
          "description": "OOXML 回写锚点；畸形节点缺少 cNvPr@id 时可能不存在"
        },
        "placeholder": {
          "type": "object",
          "properties": {
            "type": {
              "type": "string"
            },
            "idx": {
              "type": "string"
            }
          },
          "required": [
            "type"
          ],
          "additionalProperties": false,
          "description": "占位符身份；type 是 ECMA-376 默认值展开后的语义值"
        },
        "placeholderDirect": {
          "$ref": "#/definitions/PlaceholderDirectFlags",
          "description": "slide 占位符自身声明的属性位；换版式只替换未直设的继承值。"
        },
        "placeholderInheritedEffects": {
          "$ref": "#/definitions/Effects",
          "description": "仅编辑模式保留来源版式/母版的效果；不改变只读 Presentation 的既有求值语义。"
        },
        "geom": {
          "$ref": "#/definitions/GeomSpec",
          "description": "预设形状的可重算语义；继承自版式/母版时也保留，只在编辑解析中存在"
        },
        "customGeometry": {
          "$ref": "#/definitions/CustomGeometry",
          "description": "custGeom 的可编辑路径；默认渲染仍只消费 ShapeElement.path。"
        },
        "textLevelTemplate": {
          "$ref": "#/definitions/TextBody",
          "description": "版式目录的九级继承基值；与只含一个空段的首次输入模板分开。"
        },
        "editable": {
          "type": "string",
          "enum": [
            "full",
            "frame",
            "none"
          ],
          "description": "内部内容不可安全写回时只允许框架级变换；省略表示由元素类型推断为 full"
        },
        "requiresOriginal": {
          "type": "boolean",
          "const": true,
          "description": "渲染投影不足以重建源对象；失去原包时不得静默生成普通图形。"
        },
        "moveLocked": {
          "type": "boolean",
          "description": "OOXML `noMove` 约束；只禁止改变位置，不扩大成通用编辑锁。"
        },
        "textTemplate": {
          "$ref": "#/definitions/TextBody",
          "description": "编辑解析保留空 txBody 的段落与默认 run 格式；不参与普通渲染。"
        },
        "tableRowAppend": {
          "$ref": "#/definitions/TableRowAppendEditInfo",
          "description": "仅编辑模式保留追加行的表样式投影；普通预览不承担结构编辑状态。"
        },
        "tableStyle": {
          "$ref": "#/definitions/TableStyleSettings",
          "description": "来源 `a:tblPr` 的样式选择；稀疏覆盖删除后据此恢复。"
        },
        "readonlyLink": {
          "type": "boolean",
          "const": true,
          "description": "来源存在链接但其 action/关系不能安全映射到公开目标；保存必须原样保留。"
        },
        "altText": {
          "type": "object",
          "properties": {
            "title": {
              "type": "string"
            },
            "descr": {
              "type": "string"
            }
          },
          "additionalProperties": false,
          "description": "cNvPr 替代文字仅供编辑与无障碍查询，不参与视觉渲染。"
        }
      },
      "additionalProperties": false
    },
    "PlaceholderDirectFlags": {
      "type": "number",
      "description": "三类位集不能互换；运行时仍是紧凑 number，不增加投影热路径成本。"
    },
    "GeomSpec": {
      "type": "object",
      "properties": {
        "preset": {
          "type": "string"
        },
        "adj": {
          "$ref": "#/definitions/Adj"
        }
      },
      "required": [
        "preset",
        "adj"
      ],
      "additionalProperties": false,
      "description": "可跨文件格式重算的预设几何语义；调节值保持 OOXML 的原始计量口径。"
    },
    "Adj": {
      "type": "object",
      "additionalProperties": {
        "type": "number"
      }
    },
    "CustomGeometry": {
      "type": "object",
      "properties": {
        "adjustments": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryGuide"
          }
        },
        "guides": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryGuide"
          }
        },
        "paths": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryPath"
          }
        }
      },
      "required": [
        "adjustments",
        "guides",
        "paths"
      ],
      "additionalProperties": false,
      "description": "只建模顶点编辑需要的部分；ahLst/cxnLst 等未知来源节点由保留型保存原样留下。"
    },
    "CustomGeometryGuide": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "formula": {
          "type": "string"
        }
      },
      "required": [
        "name",
        "formula"
      ],
      "additionalProperties": false
    },
    "CustomGeometryPath": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "fill": {
          "type": "string"
        },
        "stroke": {
          "type": "boolean"
        },
        "extrusionOk": {
          "type": "boolean"
        },
        "closed": {
          "type": "boolean"
        },
        "commands": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryCommand"
          }
        }
      },
      "required": [
        "id",
        "width",
        "height",
        "fill",
        "stroke",
        "extrusionOk",
        "closed",
        "commands"
      ],
      "additionalProperties": false
    },
    "CustomGeometryCommand": {
      "anyOf": [
        {
          "$ref": "#/definitions/CustomGeometryMoveCommand"
        },
        {
          "$ref": "#/definitions/CustomGeometryLineCommand"
        },
        {
          "$ref": "#/definitions/CustomGeometryCubicCommand"
        },
        {
          "$ref": "#/definitions/CustomGeometryQuadraticCommand"
        },
        {
          "$ref": "#/definitions/CustomGeometryArcCommand"
        },
        {
          "$ref": "#/definitions/CustomGeometryCloseCommand"
        }
      ]
    },
    "CustomGeometryMoveCommand": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "points": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryPoint"
          }
        },
        "type": {
          "type": "string",
          "const": "move"
        }
      },
      "required": [
        "id",
        "points",
        "type"
      ],
      "additionalProperties": false
    },
    "CustomGeometryPoint": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "role": {
          "$ref": "#/definitions/CustomGeometryPointRole"
        },
        "x": {
          "$ref": "#/definitions/CustomGeometryScalar"
        },
        "y": {
          "$ref": "#/definitions/CustomGeometryScalar"
        }
      },
      "required": [
        "id",
        "role",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "CustomGeometryPointRole": {
      "type": "string",
      "enum": [
        "anchor",
        "control"
      ]
    },
    "CustomGeometryScalar": {
      "type": "object",
      "properties": {
        "expression": {
          "type": "string"
        },
        "value": {
          "type": "number"
        }
      },
      "required": [
        "expression",
        "value"
      ],
      "additionalProperties": false,
      "description": "自定义几何中的公式既要保留 OOXML 表达式，也要给编辑交互一个有限数值。"
    },
    "CustomGeometryLineCommand": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "points": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryPoint"
          }
        },
        "type": {
          "type": "string",
          "const": "line"
        }
      },
      "required": [
        "id",
        "points",
        "type"
      ],
      "additionalProperties": false
    },
    "CustomGeometryCubicCommand": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "points": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryPoint"
          }
        },
        "type": {
          "type": "string",
          "const": "cubic"
        }
      },
      "required": [
        "id",
        "points",
        "type"
      ],
      "additionalProperties": false
    },
    "CustomGeometryQuadraticCommand": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "points": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/CustomGeometryPoint"
          }
        },
        "type": {
          "type": "string",
          "const": "quadratic"
        }
      },
      "required": [
        "id",
        "points",
        "type"
      ],
      "additionalProperties": false
    },
    "CustomGeometryArcCommand": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "type": {
          "type": "string",
          "const": "arc"
        },
        "points": {
          "type": "array",
          "minItems": 0,
          "maxItems": 0
        },
        "widthRadius": {
          "$ref": "#/definitions/CustomGeometryScalar"
        },
        "heightRadius": {
          "$ref": "#/definitions/CustomGeometryScalar"
        },
        "startAngle": {
          "$ref": "#/definitions/CustomGeometryScalar"
        },
        "sweepAngle": {
          "$ref": "#/definitions/CustomGeometryScalar"
        }
      },
      "required": [
        "id",
        "type",
        "points",
        "widthRadius",
        "heightRadius",
        "startAngle",
        "sweepAngle"
      ],
      "additionalProperties": false
    },
    "CustomGeometryCloseCommand": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "type": {
          "type": "string",
          "const": "close"
        },
        "points": {
          "type": "array",
          "minItems": 0,
          "maxItems": 0
        }
      },
      "required": [
        "id",
        "type",
        "points"
      ],
      "additionalProperties": false,
      "description": "同一 a:path 可以包含多个子路径；中间 close 不能折叠成路径级 closed。"
    },
    "TextBody": {
      "type": "object",
      "properties": {
        "anchor": {
          "type": "string",
          "enum": [
            "top",
            "middle",
            "bottom"
          ]
        },
        "insets": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 4,
          "maxItems": 4,
          "description": "[上, 右, 下, 左]"
        },
        "wrap": {
          "type": "boolean"
        },
        "fontScale": {
          "type": "number",
          "description": "normAutofit 字号缩放，1 = 不缩放"
        },
        "autoFitCompute": {
          "type": "boolean",
          "description": "有 normAutofit 但文件里没写 fontScale —— 缩放比例要由渲染器自己算。 PowerPoint 只在自己排过版后才写回该属性，实测真实文件里缺失的占多数。"
        },
        "autoFitNormal": {
          "type": "boolean",
          "description": "bodyPr 含 normAutofit；显式 fontScale 时不需要动态求解，但仍属于 normal 模式。"
        },
        "lnSpcReduction": {
          "type": "number",
          "description": "normAutofit 行距压缩，0-1"
        },
        "vert": {
          "$ref": "#/definitions/TextVert",
          "description": "竖排"
        },
        "anchorCtr": {
          "type": "boolean",
          "description": "水平居中（anchorCtr）"
        },
        "autoFitShape": {
          "type": "boolean",
          "description": "spAutoFit：形状随文字增高（渲染时允许溢出）"
        },
        "columns": {
          "type": "number",
          "description": "分栏"
        },
        "columnGap": {
          "type": "number"
        },
        "spcFirstLastPara": {
          "type": "boolean",
          "description": "a:bodyPr@spcFirstLastPara；true 时保留首段 spaceBefore 与末段 spaceAfter（缺省 false）。"
        },
        "paragraphs": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/Paragraph"
          }
        },
        "warp": {
          "$ref": "#/definitions/TextWarp",
          "description": "艺术字变形（bodyPr/prstTxWarp）；adj 为 avLst 里的 gd 名 → 数值"
        },
        "editInfo": {
          "$ref": "#/definitions/TextBodyEditInfo"
        }
      },
      "required": [
        "anchor",
        "fontScale",
        "insets",
        "paragraphs",
        "wrap"
      ],
      "additionalProperties": false
    },
    "TextVert": {
      "type": "string",
      "enum": [
        "horz",
        "vert",
        "vert270",
        "wordArtVert"
      ]
    },
    "Paragraph": {
      "type": "object",
      "properties": {
        "align": {
          "type": "string",
          "enum": [
            "left",
            "center",
            "right",
            "justify"
          ]
        },
        "lvl": {
          "type": "number"
        },
        "marL": {
          "type": "number"
        },
        "indent": {
          "type": "number"
        },
        "bullet": {
          "type": [
            "string",
            "null"
          ]
        },
        "lineHeight": {
          "type": [
            "number",
            "null"
          ],
          "description": "行高倍数；null 用默认"
        },
        "spaceBefore": {
          "type": "number"
        },
        "spaceAfter": {
          "type": "number"
        },
        "runs": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TextRun"
          }
        },
        "bulletColor": {
          "type": [
            "string",
            "null"
          ],
          "description": "项目符号独立样式"
        },
        "bulletFont": {
          "type": [
            "string",
            "null"
          ]
        },
        "bulletSize": {
          "type": [
            "number",
            "null"
          ],
          "description": "相对首个 run 字号的比例"
        },
        "bulletImage": {
          "type": [
            "string",
            "null"
          ],
          "description": "图片项目符号"
        },
        "rtl": {
          "type": "boolean",
          "description": "从右到左"
        },
        "tabs": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ParagraphTabStop"
          },
          "description": "显式制表位表（按 pos 升序）；省略表示仅按默认制表间隔推进。"
        },
        "defTabSz": {
          "type": "number",
          "description": "默认制表间隔（px，来自 pPr@defTabSz）；省略表示 OOXML 缺省 914400 EMU（96px）。"
        },
        "editInfo": {
          "type": "object",
          "properties": {
            "inheritedParagraphProps": {
              "type": "object",
              "properties": {
                "level": {
                  "type": "number"
                },
                "align": {
                  "$ref": "#/definitions/Paragraph"
                },
                "lineHeight": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "spaceBefore": {
                  "type": "number"
                },
                "spaceAfter": {
                  "type": "number"
                },
                "marginLeft": {
                  "type": "number"
                },
                "indent": {
                  "type": "number"
                }
              },
              "required": [
                "level",
                "align",
                "lineHeight",
                "spaceBefore",
                "spaceAfter",
                "marginLeft",
                "indent"
              ],
              "additionalProperties": false
            },
            "directParagraphProps": {
              "type": "object",
              "properties": {
                "level": {
                  "type": "boolean",
                  "const": true
                },
                "align": {
                  "type": "boolean",
                  "const": true
                },
                "lineHeight": {
                  "type": "boolean",
                  "const": true
                },
                "spaceBefore": {
                  "type": "boolean",
                  "const": true
                },
                "spaceAfter": {
                  "type": "boolean",
                  "const": true
                },
                "marginLeft": {
                  "type": "boolean",
                  "const": true
                },
                "indent": {
                  "type": "boolean",
                  "const": true
                }
              },
              "additionalProperties": false,
              "description": "来源 pPr 直接声明过的字段；清除不存在的直设格式必须保持严格 no-op。"
            },
            "directRun": {
              "$ref": "#/definitions/TextRunDirectFlags",
              "description": "pPr/defRPr 声明的字符字段位，对本段所有 run 生效。"
            },
            "directLayout": {
              "$ref": "#/definitions/ParagraphLayoutDirectFlags",
              "description": "项目符号、方向等非工具栏段落字段的直设位。"
            },
            "autoNumbering": {
              "type": "object",
              "properties": {
                "scheme": {
                  "type": "string"
                },
                "startAt": {
                  "type": "number"
                }
              },
              "required": [
                "scheme",
                "startAt"
              ],
              "additionalProperties": false,
              "description": "自动编号语义只在编辑模式保留，投影改级后据此重算同级续号。"
            },
            "bullet": {
              "$ref": "#/definitions/ParagraphBulletInfo",
              "description": "有效值与继承值分开保留，null 清除直设时不能退回来源直设。"
            },
            "inheritedBullet": {
              "$ref": "#/definitions/ParagraphBulletInfo"
            }
          },
          "required": [
            "inheritedParagraphProps",
            "directParagraphProps",
            "directRun",
            "directLayout",
            "bullet",
            "inheritedBullet"
          ],
          "additionalProperties": false,
          "description": "只在 edit 解析保留；删除直接 pPr 时恢复继承链，而不是把有效值摊平。"
        }
      },
      "required": [
        "align",
        "lvl",
        "marL",
        "indent",
        "bullet",
        "lineHeight",
        "spaceBefore",
        "spaceAfter",
        "runs"
      ],
      "additionalProperties": false
    },
    "TextRun": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "field": {
          "type": "string",
          "description": "动态字段类型（如 slidenum）；显示文字只是跨应用缓存，字段身份不能被抹平。"
        },
        "b": {
          "type": "boolean"
        },
        "i": {
          "type": "boolean"
        },
        "u": {
          "type": "boolean"
        },
        "strike": {
          "type": "boolean"
        },
        "underline": {
          "$ref": "#/definitions/TextUnderlineStyle",
          "description": "精确下划线/删除线样式；旧消费者可继续读取上面的布尔兼容字段。"
        },
        "strikeType": {
          "$ref": "#/definitions/TextStrikeStyle"
        },
        "size": {
          "type": "number",
          "description": "px"
        },
        "color": {
          "type": "string"
        },
        "fonts": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "baseline": {
          "type": "number",
          "description": "上下标：正数上标、负数下标（百分比）"
        },
        "spacing": {
          "type": "number",
          "description": "字间距 px"
        },
        "caps": {
          "$ref": "#/definitions/TextCapsStyle",
          "description": "全大写 / 小型大写"
        },
        "outline": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextOutline"
            },
            {
              "type": "null"
            }
          ],
          "description": "文字描边"
        },
        "gradient": {
          "type": [
            "string",
            "null"
          ],
          "description": "渐变文字：CSS background-image 值"
        },
        "gradientFill": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextGradientFill"
            },
            {
              "type": "null"
            }
          ],
          "description": "生成保存使用结构值；CSS 渐变只是兼容已有渲染器的投影。"
        },
        "link": {
          "type": "string",
          "description": "超链接"
        },
        "highlight": {
          "type": [
            "string",
            "null"
          ],
          "description": "文字高亮底色"
        },
        "underlineColor": {
          "type": [
            "string",
            "null"
          ]
        },
        "shadow": {
          "type": [
            "string",
            "null"
          ],
          "description": "文字阴影（CSS text-shadow）"
        },
        "shadowEffect": {
          "anyOf": [
            {
              "type": "object",
              "properties": {
                "dx": {
                  "type": "number"
                },
                "dy": {
                  "type": "number"
                },
                "blur": {
                  "type": "number"
                },
                "color": {
                  "type": "string"
                },
                "inner": {
                  "type": "boolean",
                  "description": "内阴影"
                }
              },
              "required": [
                "dx",
                "dy",
                "blur",
                "color"
              ],
              "additionalProperties": false
            },
            {
              "type": "null"
            }
          ]
        },
        "generationIssues": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "来源包含展示模型无法完整表达的语义；无原包生成必须明确拒绝。"
        },
        "math": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/MathNode"
          },
          "description": "数学公式。非空时本 run 是一个不可断行的公式块，`text` 退化为线性文本， 仅用于搜索与导出纯文本，渲染一律走公式树。"
        },
        "editInfo": {
          "$ref": "#/definitions/TextRunEditInfo",
          "description": "仅编辑解析保留；删除直接字符格式时用它恢复继承链的有效值。"
        }
      },
      "required": [
        "text",
        "b",
        "i",
        "u",
        "strike",
        "size",
        "color",
        "fonts"
      ],
      "additionalProperties": false
    },
    "TextUnderlineStyle": {
      "type": "string",
      "enum": [
        "none",
        "words",
        "sng",
        "dbl",
        "heavy",
        "dotted",
        "dottedHeavy",
        "dash",
        "dashHeavy",
        "dashLong",
        "dashLongHeavy",
        "dotDash",
        "dotDashHeavy",
        "dotDotDash",
        "dotDotDashHeavy",
        "wavy",
        "wavyHeavy",
        "wavyDbl"
      ]
    },
    "TextStrikeStyle": {
      "type": "string",
      "enum": [
        "noStrike",
        "sngStrike",
        "dblStrike"
      ]
    },
    "TextCapsStyle": {
      "type": "string",
      "enum": [
        "none",
        "all",
        "small"
      ]
    },
    "TextOutline": {
      "type": "object",
      "properties": {
        "color": {
          "type": "string"
        },
        "width": {
          "type": "number",
          "description": "px"
        },
        "gradientFill": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextGradientFill"
            },
            {
              "type": "null"
            }
          ],
          "description": "渐变描边（`a:ln/a:gradFill`）。非空时 `color` 是首个色标，供无法绘制渐变描边的 HTML 文本路径（`-webkit-text-stroke` 只接受颜色）使用。"
        }
      },
      "required": [
        "color",
        "width"
      ],
      "additionalProperties": false
    },
    "TextGradientFill": {
      "type": "object",
      "properties": {
        "angle": {
          "type": "number"
        },
        "stops": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/GradientStop"
          }
        },
        "scaled": {
          "type": "boolean"
        }
      },
      "required": [
        "angle",
        "stops",
        "scaled"
      ],
      "additionalProperties": false,
      "description": "文字线性渐变（`a:gradFill/a:lin`）；angle 为 OOXML 角度（度，0 = 从左到右，顺时针）。"
    },
    "GradientStop": {
      "type": "object",
      "properties": {
        "pos": {
          "type": "number",
          "description": "0-1"
        },
        "color": {
          "type": "string"
        }
      },
      "required": [
        "pos",
        "color"
      ],
      "additionalProperties": false
    },
    "MathNode": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "run"
            },
            "text": {
              "type": "string"
            },
            "sty": {
              "type": "string",
              "enum": [
                "p",
                "i",
                "b",
                "bi"
              ]
            }
          },
          "required": [
            "kind",
            "text"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "frac"
            },
            "num": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "den": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "type": {
              "type": "string",
              "enum": [
                "bar",
                "noBar",
                "skw",
                "lin"
              ]
            }
          },
          "required": [
            "kind",
            "num",
            "den"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "rad"
            },
            "deg": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "base": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            }
          },
          "required": [
            "kind",
            "deg",
            "base"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "script"
            },
            "base": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "sup": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "sub": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            }
          },
          "required": [
            "kind",
            "base"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "nary"
            },
            "chr": {
              "type": "string"
            },
            "sub": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "sup": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "base": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "underOver": {
              "type": "boolean"
            }
          },
          "required": [
            "kind",
            "chr",
            "sub",
            "sup",
            "base",
            "underOver"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "delim"
            },
            "beg": {
              "type": "string"
            },
            "end": {
              "type": "string"
            },
            "sep": {
              "type": "string"
            },
            "items": {
              "type": "array",
              "items": {
                "type": "array",
                "items": {
                  "$ref": "#/definitions/MathNode"
                }
              }
            }
          },
          "required": [
            "kind",
            "beg",
            "end",
            "sep",
            "items"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "matrix"
            },
            "rows": {
              "type": "array",
              "items": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "$ref": "#/definitions/MathNode"
                  }
                }
              }
            }
          },
          "required": [
            "kind",
            "rows"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "acc"
            },
            "chr": {
              "type": "string"
            },
            "base": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "below": {
              "type": "boolean"
            }
          },
          "required": [
            "kind",
            "chr",
            "base"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "lim"
            },
            "base": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "limit": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/MathNode"
              }
            },
            "below": {
              "type": "boolean"
            }
          },
          "required": [
            "kind",
            "base",
            "limit",
            "below"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "stack"
            },
            "rows": {
              "type": "array",
              "items": {
                "type": "array",
                "items": {
                  "$ref": "#/definitions/MathNode"
                }
              }
            }
          },
          "required": [
            "kind",
            "rows"
          ],
          "additionalProperties": false
        }
      ],
      "description": "数学公式树 —— 与文件格式无关，OMML 与将来的 MathML 都归一到这里。 渲染层据此做排版（需要文本测量，所以排版在渲染层而非解析层）。"
    },
    "TextRunEditInfo": {
      "type": "object",
      "properties": {
        "inheritedRunProps": {
          "type": "object",
          "properties": {
            "b": {
              "type": "boolean"
            },
            "i": {
              "type": "boolean"
            },
            "u": {
              "type": "boolean"
            },
            "strike": {
              "type": "boolean"
            },
            "underline": {
              "$ref": "#/definitions/TextUnderlineStyle"
            },
            "strikeType": {
              "$ref": "#/definitions/TextStrikeStyle"
            },
            "size": {
              "type": "number"
            },
            "color": {
              "type": "string"
            },
            "fonts": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "baseline": {
              "type": "number"
            },
            "spacing": {
              "type": "number"
            },
            "caps": {
              "$ref": "#/definitions/TextCapsStyle"
            },
            "outline": {
              "$ref": "#/definitions/TextRun"
            },
            "gradient": {
              "type": [
                "string",
                "null"
              ]
            },
            "gradientFill": {
              "$ref": "#/definitions/TextRun"
            },
            "shadow": {
              "type": [
                "string",
                "null"
              ]
            },
            "shadowEffect": {
              "$ref": "#/definitions/TextRun"
            },
            "generationIssues": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "highlight": {
              "type": [
                "string",
                "null"
              ]
            },
            "underlineColor": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "b",
            "i",
            "u",
            "strike",
            "size",
            "color",
            "fonts"
          ],
          "additionalProperties": false
        },
        "inheritedFontSlots": {
          "$ref": "#/definitions/TextFontSlots",
          "description": "继承链按脚本求值后的槽位；清除单字体直设时不能从去重后的 CSS 字体栈反推。"
        },
        "direct": {
          "$ref": "#/definitions/TextRunDirectFlags",
          "description": "rPr 自己声明的字符字段位；段落 defRPr 的直设位另存于 Paragraph.editInfo。"
        },
        "fontSlots": {
          "$ref": "#/definitions/TextFontSlots",
          "description": "有效字体按脚本保留；换版式时只重基未直设的脚本槽。"
        },
        "readonlyLink": {
          "type": "boolean",
          "const": true,
          "description": "来源 hlinkClick 无法安全解析；编辑层只展示只读占位，不暴露原始 action/URL。"
        }
      },
      "required": [
        "inheritedRunProps",
        "direct",
        "fontSlots"
      ],
      "additionalProperties": false
    },
    "TextFontSlots": {
      "type": "object",
      "properties": {
        "latin": {
          "type": [
            "string",
            "null"
          ]
        },
        "eastAsian": {
          "type": [
            "string",
            "null"
          ]
        },
        "complexScript": {
          "type": [
            "string",
            "null"
          ]
        }
      },
      "required": [
        "latin",
        "eastAsian",
        "complexScript"
      ],
      "additionalProperties": false
    },
    "TextRunDirectFlags": {
      "type": "number"
    },
    "ParagraphTabStop": {
      "type": "object",
      "properties": {
        "pos": {
          "type": "number",
          "description": "距文本框内容左缘的绝对位置（px，由 EMU 换算）。"
        },
        "align": {
          "type": "string",
          "enum": [
            "l",
            "ctr",
            "r",
            "dec"
          ],
          "description": "l=左对齐（默认）, ctr=居中, r=右对齐, dec=小数点对齐。"
        }
      },
      "required": [
        "pos",
        "align"
      ],
      "additionalProperties": false,
      "description": "DrawingML 段落制表位（a:pPr/a:tabLst/a:tab）。"
    },
    "ParagraphLayoutDirectFlags": {
      "type": "number"
    },
    "ParagraphBulletInfo": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "none"
            }
          },
          "required": [
            "kind"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "enum": [
                        "percent",
                        "points"
                      ]
                    },
                    "value": {
                      "type": "number"
                    }
                  },
                  "required": [
                    "kind",
                    "value"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "char"
            },
            "char": {
              "type": "string"
            }
          },
          "required": [
            "char",
            "kind"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "enum": [
                        "percent",
                        "points"
                      ]
                    },
                    "value": {
                      "type": "number"
                    }
                  },
                  "required": [
                    "kind",
                    "value"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "autoNum"
            },
            "type": {
              "type": "string"
            },
            "startAt": {
              "type": "number"
            }
          },
          "required": [
            "kind",
            "startAt",
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "enum": [
                        "percent",
                        "points"
                      ]
                    },
                    "value": {
                      "type": "number"
                    }
                  },
                  "required": [
                    "kind",
                    "value"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "image"
            },
            "rid": {
              "type": "string"
            },
            "src": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "kind",
            "rid",
            "src"
          ]
        }
      ],
      "description": "编辑查询所需的项目符号来源语义；渲染仍只消费 Paragraph.bullet/bulletImage。"
    },
    "TextWarp": {
      "type": "object",
      "properties": {
        "preset": {
          "type": "string",
          "description": "预设名，如 textArchUp / textWave1"
        },
        "adj": {
          "type": "object",
          "additionalProperties": {
            "type": "number"
          },
          "description": "avLst：adj / adj1 / adj2 → 原始数值（角度为 1/60000 度，比例为 1/100000）"
        },
        "generationIssues": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      },
      "required": [
        "preset",
        "adj"
      ],
      "additionalProperties": false
    },
    "TextBodyEditInfo": {
      "type": "object",
      "properties": {
        "inherited": {
          "$ref": "#/definitions/TextBodyLayoutProperties",
          "description": "去掉当前形状 bodyPr 后，由版式、母版和 OOXML 默认值求出的结果。"
        },
        "direct": {
          "type": "number",
          "description": "当前形状 bodyPr 真正直设的字段位；紧凑表示避免空文字框批量历史膨胀。"
        }
      },
      "required": [
        "direct"
      ],
      "additionalProperties": false
    },
    "TextBodyLayoutProperties": {
      "type": "object",
      "properties": {
        "anchor": {
          "type": "string",
          "enum": [
            "top",
            "middle",
            "bottom"
          ]
        },
        "insets": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 4,
          "maxItems": 4,
          "description": "[上, 右, 下, 左]"
        },
        "wrap": {
          "type": "boolean"
        },
        "fontScale": {
          "type": "number",
          "description": "normAutofit 字号缩放，1 = 不缩放"
        },
        "autoFitCompute": {
          "type": "boolean",
          "description": "有 normAutofit 但文件里没写 fontScale —— 缩放比例要由渲染器自己算。 PowerPoint 只在自己排过版后才写回该属性，实测真实文件里缺失的占多数。"
        },
        "autoFitNormal": {
          "type": "boolean",
          "description": "bodyPr 含 normAutofit；显式 fontScale 时不需要动态求解，但仍属于 normal 模式。"
        },
        "lnSpcReduction": {
          "type": "number",
          "description": "normAutofit 行距压缩，0-1"
        },
        "vert": {
          "$ref": "#/definitions/TextVert",
          "description": "竖排"
        },
        "anchorCtr": {
          "type": "boolean",
          "description": "水平居中（anchorCtr）"
        },
        "autoFitShape": {
          "type": "boolean",
          "description": "spAutoFit：形状随文字增高（渲染时允许溢出）"
        },
        "columns": {
          "type": "number",
          "description": "分栏"
        },
        "columnGap": {
          "type": "number"
        },
        "spcFirstLastPara": {
          "type": "boolean",
          "description": "a:bodyPr@spcFirstLastPara；true 时保留首段 spaceBefore 与末段 spaceAfter（缺省 false）。"
        }
      },
      "required": [
        "anchor",
        "insets",
        "wrap",
        "fontScale"
      ],
      "additionalProperties": false
    },
    "TableRowAppendEditInfo": {
      "type": "object",
      "properties": {
        "previousLast": {
          "$ref": "#/definitions/TableRow",
          "description": "单行表的原末行同时是 firstRow，追加后不能用普通条纹模板替代。"
        },
        "regular": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TableRow"
          },
          "minItems": 2,
          "maxItems": 2,
          "description": "非末行按条纹奇偶交替使用；第二项也精确对应原末行失去 lastRow 后的样式。"
        },
        "last": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TableRow"
          },
          "minItems": 2,
          "maxItems": 2,
          "description": "未启用 lastRow 时末行仍参与行条纹，因此也必须保留奇偶两态。"
        }
      },
      "required": [
        "regular",
        "last"
      ],
      "additionalProperties": false
    },
    "TableRow": {
      "type": "object",
      "properties": {
        "height": {
          "type": "number"
        },
        "cells": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TableCell"
          }
        }
      },
      "required": [
        "height",
        "cells"
      ],
      "additionalProperties": false
    },
    "TableCell": {
      "type": "object",
      "properties": {
        "colSpan": {
          "type": "number"
        },
        "rowSpan": {
          "type": "number"
        },
        "merged": {
          "type": "boolean",
          "description": "被合并覆盖的占位格，不渲染"
        },
        "fill": {
          "anyOf": [
            {
              "$ref": "#/definitions/Fill"
            },
            {
              "type": "null"
            }
          ]
        },
        "text": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextBody"
            },
            {
              "type": "null"
            }
          ]
        },
        "borders": {
          "$ref": "#/definitions/CellBorders"
        },
        "margins": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 4,
          "maxItems": 4,
          "description": "[上,右,下,左] px"
        },
        "vAlign": {
          "type": "string",
          "enum": [
            "top",
            "middle",
            "bottom"
          ]
        },
        "vert": {
          "$ref": "#/definitions/TextVert",
          "description": "竖排文字方向"
        },
        "editInfo": {
          "type": "object",
          "properties": {
            "textTemplate": {
              "$ref": "#/definitions/TextBody"
            },
            "styleBase": {
              "$ref": "#/definitions/TableCellStyleBase"
            }
          },
          "additionalProperties": false,
          "description": "仅编辑解析保留空单元格的段落与 endParaRPr 格式入口；不参与普通渲染。"
        }
      },
      "required": [
        "colSpan",
        "rowSpan",
        "merged",
        "fill",
        "text"
      ],
      "additionalProperties": false
    },
    "Fill": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "solid"
            },
            "color": {
              "type": "string"
            }
          },
          "required": [
            "type",
            "color"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "gradient"
            },
            "angle": {
              "type": "number"
            },
            "stops": {
              "type": "array",
              "items": {
                "$ref": "#/definitions/GradientStop"
              }
            },
            "radial": {
              "type": "boolean"
            },
            "radialPath": {
              "type": "string",
              "enum": [
                "circle",
                "rect",
                "shape"
              ],
              "description": "DrawingML a:path@path；缺省按 'circle' 处理。"
            },
            "fillToRect": {
              "$ref": "#/definitions/GradientRect",
              "description": "DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。"
            },
            "tileRect": {
              "$ref": "#/definitions/GradientRect",
              "description": "DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。"
            }
          },
          "required": [
            "type",
            "angle",
            "stops"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "image"
            },
            "src": {
              "type": "string"
            },
            "tile": {
              "$ref": "#/definitions/ImageTile"
            },
            "alpha": {
              "type": "number"
            },
            "crop": {
              "type": "object",
              "properties": {
                "l": {
                  "type": "number"
                },
                "t": {
                  "type": "number"
                },
                "r": {
                  "type": "number"
                },
                "b": {
                  "type": "number"
                }
              },
              "required": [
                "l",
                "t",
                "r",
                "b"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "type",
            "src"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "pattern"
            },
            "fg": {
              "type": "string"
            },
            "bg": {
              "type": "string"
            },
            "preset": {
              "type": "string"
            }
          },
          "required": [
            "type",
            "fg",
            "bg",
            "preset"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "none"
            }
          },
          "required": [
            "type"
          ],
          "additionalProperties": false
        }
      ]
    },
    "GradientRect": {
      "type": "object",
      "properties": {
        "l": {
          "type": "number"
        },
        "t": {
          "type": "number"
        },
        "r": {
          "type": "number"
        },
        "b": {
          "type": "number"
        }
      },
      "required": [
        "l",
        "t",
        "r",
        "b"
      ],
      "additionalProperties": false,
      "description": "DrawingML 相对矩形（ST_RelativeRect）：四边内缩比例（0-1，可为负值或 >1）。"
    },
    "ImageTile": {
      "type": "object",
      "properties": {
        "sx": {
          "type": "number"
        },
        "sy": {
          "type": "number"
        },
        "flip": {
          "type": "string"
        },
        "tx": {
          "type": "number",
          "description": "首块相对对齐锚点的额外偏移，单位为 Schema 的 CSS px。"
        },
        "ty": {
          "type": "number"
        },
        "algn": {
          "$ref": "#/definitions/ImageTileAlignment",
          "description": "OOXML ST_RectAlignment；缺省语义是左上角。"
        },
        "sourceWidth": {
          "type": "number",
          "description": "srcRect 与 sx/sy 作用前，按 blipFill@dpi 求得的图片物理尺寸。"
        },
        "sourceHeight": {
          "type": "number"
        }
      },
      "required": [
        "sx",
        "sy",
        "flip"
      ],
      "additionalProperties": false
    },
    "ImageTileAlignment": {
      "type": "string",
      "enum": [
        "tl",
        "t",
        "tr",
        "l",
        "ctr",
        "r",
        "bl",
        "b",
        "br"
      ]
    },
    "CellBorders": {
      "type": "object",
      "properties": {
        "l": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "null"
            }
          ]
        },
        "r": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "null"
            }
          ]
        },
        "t": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "null"
            }
          ]
        },
        "b": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "additionalProperties": false
    },
    "Stroke": {
      "type": "object",
      "properties": {
        "color": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "dash": {
          "anyOf": [
            {
              "type": "array",
              "items": {
                "type": "number"
              }
            },
            {
              "type": "null"
            }
          ]
        },
        "cap": {
          "type": "string",
          "enum": [
            "butt",
            "round",
            "square"
          ]
        },
        "join": {
          "type": "string",
          "enum": [
            "miter",
            "round",
            "bevel"
          ]
        },
        "head": {
          "$ref": "#/definitions/LineEnd"
        },
        "tail": {
          "$ref": "#/definitions/LineEnd"
        },
        "compound": {
          "type": "string",
          "description": "复合线型（双线等）暂只用于标记"
        },
        "gradientFill": {
          "anyOf": [
            {
              "$ref": "#/definitions/GradientFill"
            },
            {
              "type": "null"
            }
          ],
          "description": "渐变描边（`a:ln/a:gradFill`）。非空时 `color` 仍保留首个色标， 供不支持渐变描边的旧消费方与端点箭头 marker 回退。"
        }
      },
      "required": [
        "color",
        "width",
        "dash"
      ],
      "additionalProperties": false
    },
    "LineEnd": {
      "type": "object",
      "properties": {
        "type": {
          "$ref": "#/definitions/LineEndType"
        },
        "w": {
          "type": "number",
          "description": "相对线宽的倍数"
        },
        "h": {
          "type": "number"
        }
      },
      "required": [
        "type",
        "w",
        "h"
      ],
      "additionalProperties": false
    },
    "LineEndType": {
      "type": "string",
      "enum": [
        "none",
        "triangle",
        "stealth",
        "diamond",
        "oval",
        "arrow"
      ]
    },
    "GradientFill": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "gradient"
        },
        "angle": {
          "type": "number"
        },
        "stops": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/GradientStop"
          }
        },
        "radial": {
          "type": "boolean"
        },
        "radialPath": {
          "type": "string",
          "enum": [
            "circle",
            "rect",
            "shape"
          ],
          "description": "DrawingML a:path@path；缺省按 'circle' 处理。"
        },
        "fillToRect": {
          "$ref": "#/definitions/GradientRect",
          "description": "DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。"
        },
        "tileRect": {
          "$ref": "#/definitions/GradientRect",
          "description": "DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。"
        }
      },
      "required": [
        "type",
        "angle",
        "stops"
      ],
      "additionalProperties": false,
      "description": "渐变填充（线性或径向）；供 Fill 与 Stroke.gradientFill 共用。"
    },
    "TableCellStyleBase": {
      "type": "object",
      "properties": {
        "fill": {
          "anyOf": [
            {
              "$ref": "#/definitions/Fill"
            },
            {
              "type": "null"
            }
          ]
        },
        "borders": {
          "$ref": "#/definitions/CellBorders"
        },
        "text": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextBody"
            },
            {
              "type": "null"
            }
          ]
        },
        "textTemplate": {
          "$ref": "#/definitions/TextBody"
        }
      },
      "required": [
        "fill",
        "borders",
        "text"
      ],
      "additionalProperties": false,
      "description": "切换表样式前的单元格直设基线；样式只能填补这些值没有覆盖的字段。"
    },
    "TableStyleSettings": {
      "type": "object",
      "properties": {
        "styleId": {
          "type": "string"
        },
        "firstRow": {
          "type": "boolean"
        },
        "lastRow": {
          "type": "boolean"
        },
        "bandRow": {
          "type": "boolean"
        },
        "firstCol": {
          "type": "boolean"
        },
        "lastCol": {
          "type": "boolean"
        },
        "bandCol": {
          "type": "boolean"
        }
      },
      "required": [
        "styleId",
        "firstRow",
        "lastRow",
        "bandRow",
        "firstCol",
        "lastCol",
        "bandCol"
      ],
      "additionalProperties": false
    },
    "Shape3D": {
      "type": "object",
      "properties": {
        "extrusion": {
          "type": "number",
          "description": "挤出深度 px"
        },
        "extrusionColor": {
          "type": "string",
          "description": "挤出面颜色"
        },
        "bevelTop": {
          "type": "number",
          "description": "顶部斜角高度 px"
        },
        "bevelBottom": {
          "type": "number",
          "description": "底部斜角高度 px"
        },
        "contourWidth": {
          "type": "number",
          "description": "轮廓线宽 px"
        },
        "contourColor": {
          "type": "string"
        },
        "material": {
          "type": "string",
          "description": "材质预设名，用于选择高光强度"
        },
        "rotX": {
          "type": "number",
          "description": "场景绕 X / Y / Z 轴的旋转角度（度）。"
        },
        "rotY": {
          "type": "number"
        },
        "rotZ": {
          "type": "number"
        },
        "camera": {
          "type": "string",
          "description": "DrawingML 相机预设；显式旋转优先于预设观察方向。"
        },
        "fieldOfView": {
          "type": "number",
          "description": "透视视野角（度）、相机缩放倍率。"
        },
        "zoom": {
          "type": "number"
        },
        "z": {
          "type": "number",
          "description": "正面距基准平面的高度 px。"
        },
        "bevelTopWidth": {
          "type": "number"
        },
        "bevelBottomWidth": {
          "type": "number"
        },
        "lightRig": {
          "type": "string"
        },
        "lightDirection": {
          "type": "string"
        },
        "lightRotX": {
          "type": "number",
          "description": "lightRig/rot 的三轴旋转角（度），来自 lat/lon/rev（1/60000 度）。"
        },
        "lightRotY": {
          "type": "number"
        },
        "lightRotZ": {
          "type": "number"
        },
        "bevelTopPreset": {
          "type": "string",
          "description": "顶部/底部斜角剖面预设名（DrawingML ST_BevelPresetType，缺省 'circle'）。"
        },
        "bevelBottomPreset": {
          "type": "string"
        }
      },
      "additionalProperties": false,
      "description": "格式无关的三维场景；按需 three-d 模块投影为 SVG，默认渲染保留轻量近似。"
    },
    "ShapeSubPath": {
      "type": "object",
      "properties": {
        "d": {
          "type": "string"
        },
        "fill": {
          "$ref": "#/definitions/PathFillMode",
          "description": "缺省 'norm'。"
        },
        "stroke": {
          "type": "boolean",
          "description": "缺省 true；false 表示 a:path@stroke=\"0\" 不描边。"
        }
      },
      "required": [
        "d"
      ],
      "additionalProperties": false,
      "description": "自定义几何中携带独立 fill/stroke 属性的单条 <a:path> 投影。"
    },
    "PathFillMode": {
      "type": "string",
      "enum": [
        "norm",
        "none",
        "darken",
        "darkenLess",
        "lighten",
        "lightenLess"
      ],
      "description": "DrawingML ST_PathFillMode；控制多 <a:path> 形状中单条子路径的填色明暗或关闭填充。"
    },
    "TextRect": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y",
        "w",
        "h"
      ],
      "additionalProperties": false,
      "description": "形状几何固有的文本排布框（局部坐标 0..w, 0..h，来自预设或 custGeom 的 <a:rect>）。"
    },
    "ImageElement": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        },
        "rot": {
          "type": "number"
        },
        "flipH": {
          "type": "boolean"
        },
        "flipV": {
          "type": "boolean"
        },
        "effects": {
          "$ref": "#/definitions/Effects"
        },
        "link": {
          "type": "string",
          "description": "超链接目标（外部 URL 或 slide:<index>）"
        },
        "name": {
          "type": "string",
          "description": "无障碍/调试用名称"
        },
        "id": {
          "type": "number",
          "description": "形状 id（来自 cNvPr@id），动画以此定位目标"
        },
        "editInfo": {
          "$ref": "#/definitions/ElementEditInfo",
          "description": "仅 `parse(..., { edit: true })` 时存在，不参与渲染"
        },
        "scene3d": {
          "$ref": "#/definitions/Shape3D",
          "description": "立体效果"
        },
        "kind": {
          "type": "string",
          "const": "image"
        },
        "src": {
          "type": "string",
          "description": "图片地址；媒体对象无封面帧时可能为空串"
        },
        "crop": {
          "anyOf": [
            {
              "type": "object",
              "properties": {
                "l": {
                  "type": "number"
                },
                "t": {
                  "type": "number"
                },
                "r": {
                  "type": "number"
                },
                "b": {
                  "type": "number"
                }
              },
              "required": [
                "l",
                "t",
                "r",
                "b"
              ],
              "additionalProperties": false
            },
            {
              "type": "null"
            }
          ],
          "description": "裁剪比例 0-1，来自 srcRect"
        },
        "clipPath": {
          "type": [
            "string",
            "null"
          ],
          "description": "图片被裁剪进的形状轮廓（局部坐标 path）"
        },
        "alpha": {
          "type": "number",
          "description": "0-1，来自 alphaModFix"
        },
        "filter": {
          "type": "string",
          "description": "CSS filter，用于 duotone / 灰度 / 亮度对比度"
        },
        "duotone": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "minItems": 2,
          "maxItems": 2,
          "description": "双色调的暗部与亮部颜色，独立于 CSS 灰度/亮度滤镜。"
        },
        "stroke": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "null"
            }
          ]
        },
        "media": {
          "$ref": "#/definitions/MediaInfo",
          "description": "音视频对象：渲染封面帧 + 播放标识"
        }
      },
      "required": [
        "crop",
        "flipH",
        "flipV",
        "h",
        "kind",
        "rot",
        "src",
        "w",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "MediaInfo": {
      "type": "object",
      "properties": {
        "kind": {
          "type": "string",
          "enum": [
            "audio",
            "video"
          ]
        },
        "src": {
          "type": [
            "string",
            "null"
          ],
          "description": "媒体地址：包内资源为 blob URL，外链为原始 URL；解析不到时为 null"
        },
        "external": {
          "type": "boolean",
          "description": "来自 r:link 的外部链接"
        },
        "mime": {
          "type": "string",
          "description": "媒体 MIME，便于将来交给 <video>/<audio>"
        },
        "spid": {
          "type": "number",
          "description": "PowerPoint shape id（cNvPr id）；timing 树的媒体节点按它关联目标"
        },
        "playback": {
          "type": "object",
          "properties": {
            "volume": {
              "type": "number",
              "description": "[0,1]，来自 cMediaNode@vol 千分比；mute 为 0"
            },
            "loop": {
              "type": "boolean",
              "description": "cTn@repeatCount=\"indefinite\""
            },
            "clickGroup": {
              "type": "number",
              "description": "与 Slide.animations 的 clickGroup 同一套编号，导出层按页时间轴换算起始时刻"
            }
          },
          "required": [
            "volume",
            "loop",
            "clickGroup"
          ],
          "additionalProperties": false,
          "description": "timing 树媒体节点（p:audio/p:video 的 cMediaNode）的播放语义；无动画关联的媒体没有"
        }
      },
      "required": [
        "kind",
        "src"
      ],
      "additionalProperties": false,
      "description": "媒体对象（音频 / 视频）：封面帧走 ImageElement.src，本字段记录可播放的源"
    },
    "GroupElement": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        },
        "rot": {
          "type": "number"
        },
        "flipH": {
          "type": "boolean"
        },
        "flipV": {
          "type": "boolean"
        },
        "effects": {
          "$ref": "#/definitions/Effects"
        },
        "link": {
          "type": "string",
          "description": "超链接目标（外部 URL 或 slide:<index>）"
        },
        "name": {
          "type": "string",
          "description": "无障碍/调试用名称"
        },
        "id": {
          "type": "number",
          "description": "形状 id（来自 cNvPr@id），动画以此定位目标"
        },
        "editInfo": {
          "$ref": "#/definitions/ElementEditInfo",
          "description": "仅 `parse(..., { edit: true })` 时存在，不参与渲染"
        },
        "scene3d": {
          "$ref": "#/definitions/Shape3D",
          "description": "立体效果"
        },
        "kind": {
          "type": "string",
          "const": "group"
        },
        "colorMode": {
          "type": "string",
          "enum": [
            "gray",
            "bw"
          ],
          "description": "组合完成后对图像填充、渐变和特效整体调色；默认保留原色。"
        },
        "childX": {
          "type": "number",
          "description": "子坐标系原点与缩放：child 坐标先减 (childX,childY) 再乘 scale"
        },
        "childY": {
          "type": "number"
        },
        "scaleX": {
          "type": "number"
        },
        "scaleY": {
          "type": "number"
        },
        "children": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/SlideElement"
          }
        }
      },
      "required": [
        "childX",
        "childY",
        "children",
        "flipH",
        "flipV",
        "h",
        "kind",
        "rot",
        "scaleX",
        "scaleY",
        "w",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "TableElement": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        },
        "rot": {
          "type": "number"
        },
        "flipH": {
          "type": "boolean"
        },
        "flipV": {
          "type": "boolean"
        },
        "effects": {
          "$ref": "#/definitions/Effects"
        },
        "link": {
          "type": "string",
          "description": "超链接目标（外部 URL 或 slide:<index>）"
        },
        "name": {
          "type": "string",
          "description": "无障碍/调试用名称"
        },
        "id": {
          "type": "number",
          "description": "形状 id（来自 cNvPr@id），动画以此定位目标"
        },
        "editInfo": {
          "$ref": "#/definitions/ElementEditInfo",
          "description": "仅 `parse(..., { edit: true })` 时存在，不参与渲染"
        },
        "scene3d": {
          "$ref": "#/definitions/Shape3D",
          "description": "立体效果"
        },
        "kind": {
          "type": "string",
          "const": "table"
        },
        "colWidths": {
          "type": "array",
          "items": {
            "type": "number"
          }
        },
        "rows": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TableRow"
          }
        }
      },
      "required": [
        "colWidths",
        "flipH",
        "flipV",
        "h",
        "kind",
        "rot",
        "rows",
        "w",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "UnsupportedElement": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "w": {
          "type": "number"
        },
        "h": {
          "type": "number"
        },
        "rot": {
          "type": "number"
        },
        "flipH": {
          "type": "boolean"
        },
        "flipV": {
          "type": "boolean"
        },
        "effects": {
          "$ref": "#/definitions/Effects"
        },
        "link": {
          "type": "string",
          "description": "超链接目标（外部 URL 或 slide:<index>）"
        },
        "name": {
          "type": "string",
          "description": "无障碍/调试用名称"
        },
        "id": {
          "type": "number",
          "description": "形状 id（来自 cNvPr@id），动画以此定位目标"
        },
        "editInfo": {
          "$ref": "#/definitions/ElementEditInfo",
          "description": "仅 `parse(..., { edit: true })` 时存在，不参与渲染"
        },
        "scene3d": {
          "$ref": "#/definitions/Shape3D",
          "description": "立体效果"
        },
        "kind": {
          "type": "string",
          "const": "unsupported"
        },
        "label": {
          "type": "string"
        },
        "preview": {
          "type": "string",
          "description": "无法编辑原语义时仍保留其静态预览；编辑模型始终只开放 frame 能力。"
        }
      },
      "required": [
        "flipH",
        "flipV",
        "h",
        "kind",
        "label",
        "rot",
        "w",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "ElementClipboardRecordMeta": {
      "type": "object",
      "properties": {
        "copyBatchId": {
          "type": "string",
          "description": "同一次复制操作的来源证明；粘贴时用来拒绝拼接多个来源的伪造树。"
        },
        "editable": {
          "$ref": "#/definitions/EditableKind"
        },
        "anchored": {
          "type": "boolean"
        },
        "sourceSpid": {
          "type": "number"
        },
        "geom": {
          "$ref": "#/definitions/GeomSpec"
        },
        "frameData": {
          "type": "object",
          "properties": {
            "namespace": {
              "type": "string"
            },
            "value": {
              "type": "string"
            }
          },
          "required": [
            "namespace",
            "value"
          ],
          "additionalProperties": false,
          "description": "无独立来源部件的新建框架由注册扩展验证并重建。"
        },
        "frameToSlide": {
          "$ref": "#/definitions/AffineMatrix",
          "description": "复制时根元素的 frame → slide 视觉矩阵；后代不需要重复携带。"
        },
        "link": {
          "$ref": "#/definitions/ClipboardPortableLink"
        },
        "textLinks": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ClipboardTextLink"
          }
        }
      },
      "required": [
        "copyBatchId",
        "editable",
        "anchored"
      ],
      "additionalProperties": false
    },
    "EditableKind": {
      "type": "string",
      "enum": [
        "full",
        "frame",
        "none"
      ]
    },
    "AffineMatrix": {
      "type": "object",
      "properties": {
        "a": {
          "type": "number"
        },
        "b": {
          "type": "number"
        },
        "c": {
          "type": "number"
        },
        "d": {
          "type": "number"
        },
        "e": {
          "type": "number"
        },
        "f": {
          "type": "number"
        }
      },
      "required": [
        "a",
        "b",
        "c",
        "d",
        "e",
        "f"
      ],
      "additionalProperties": false,
      "description": "SVG 同口径仿射矩阵：x' = ax + cy + e，y' = bx + dy + f。"
    },
    "ClipboardPortableLink": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "external"
            },
            "href": {
              "type": "string"
            }
          },
          "required": [
            "kind",
            "href"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "slide"
            },
            "sourceSlideId": {
              "$ref": "#/definitions/SlideId"
            },
            "packageTarget": {
              "type": "object",
              "properties": {
                "rootHash": {
                  "type": "string"
                },
                "closureHash": {
                  "type": "string"
                }
              },
              "required": [
                "rootHash",
                "closureHash"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "kind",
            "sourceSlideId"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "none"
            }
          },
          "required": [
            "kind"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "unsupported"
            }
          },
          "required": [
            "kind"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "relative"
            },
            "action": {
              "type": "string",
              "enum": [
                "next",
                "previous",
                "first",
                "last"
              ]
            }
          },
          "required": [
            "kind",
            "action"
          ],
          "additionalProperties": false
        }
      ]
    },
    "ClipboardTextLink": {
      "type": "object",
      "properties": {
        "paragraph": {
          "type": "number"
        },
        "run": {
          "type": "number"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "value": {
          "$ref": "#/definitions/ClipboardPortableLink"
        }
      },
      "required": [
        "paragraph",
        "run",
        "value"
      ],
      "additionalProperties": false
    },
    "ClipboardXmlRoot": {
      "type": "object",
      "properties": {
        "markup": {
          "type": "string"
        },
        "namespaces": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "hostSpids": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "relationships": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/ClipboardRelationship"
          }
        }
      },
      "required": [
        "markup",
        "namespaces",
        "hostSpids"
      ],
      "additionalProperties": false
    },
    "ClipboardRelationship": {
      "type": "object",
      "properties": {
        "sourceId": {
          "type": "string",
          "description": "宿主片段中原始的 r:id / r:embed / r:link 值。"
        },
        "type": {
          "type": "string"
        },
        "target": {
          "type": "string"
        },
        "targetMode": {
          "type": "string",
          "const": "External"
        },
        "resourceHash": {
          "type": "string"
        },
        "packageTarget": {
          "type": "object",
          "properties": {
            "rootHash": {
              "type": "string",
              "description": "根内容与关系图都不包含 part 路径，目标包据此重新定位等价闭包。"
            },
            "closureHash": {
              "type": "string"
            }
          },
          "required": [
            "rootHash",
            "closureHash"
          ],
          "additionalProperties": false,
          "description": "复杂 OOXML 对象只在目标包拥有同一闭包时复用，不把未知格式静默扁平化。"
        }
      },
      "required": [
        "sourceId",
        "type"
      ],
      "additionalProperties": false
    },
    "ClipboardResource": {
      "type": "object",
      "properties": {
        "hash": {
          "type": "string"
        },
        "mime": {
          "type": "string"
        },
        "extension": {
          "type": "string"
        },
        "bytes": {
          "type": "string"
        }
      },
      "required": [
        "hash",
        "mime",
        "extension",
        "bytes"
      ],
      "additionalProperties": false
    },
    "AddShapeCommand": {
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "slideId": {
              "$ref": "#/definitions/SlideId"
            },
            "type": {
              "type": "string",
              "const": "AddShape"
            },
            "preset": {
              "type": "string"
            },
            "rect": {
              "type": "object",
              "properties": {
                "x": {
                  "type": "number"
                },
                "y": {
                  "type": "number"
                },
                "w": {
                  "type": "number"
                },
                "h": {
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y",
                "w",
                "h"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "preset",
            "rect",
            "slideId",
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "target": {
              "$ref": "#/definitions/DesignTarget"
            },
            "type": {
              "type": "string",
              "const": "AddShape"
            },
            "preset": {
              "type": "string"
            },
            "rect": {
              "type": "object",
              "properties": {
                "x": {
                  "type": "number"
                },
                "y": {
                  "type": "number"
                },
                "w": {
                  "type": "number"
                },
                "h": {
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y",
                "w",
                "h"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "preset",
            "rect",
            "target",
            "type"
          ]
        }
      ]
    },
    "DesignTarget": {
      "anyOf": [
        {
          "$ref": "#/definitions/LayoutDesignTarget"
        },
        {
          "$ref": "#/definitions/MasterDesignTarget"
        }
      ]
    },
    "LayoutDesignTarget": {
      "type": "object",
      "properties": {
        "kind": {
          "type": "string",
          "const": "layout"
        },
        "id": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "id"
      ],
      "additionalProperties": false,
      "description": "设计来源必须带领域种类，调用方不能把 OPC part 冒充普通 SlideId。"
    },
    "MasterDesignTarget": {
      "type": "object",
      "properties": {
        "kind": {
          "type": "string",
          "const": "master"
        },
        "id": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "id"
      ],
      "additionalProperties": false
    },
    "SetCropCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetCrop"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "crop": {
          "anyOf": [
            {
              "$ref": "#/definitions/ImageCrop"
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复来源；全零对象明确写出不裁剪。"
        }
      },
      "required": [
        "type",
        "id",
        "crop"
      ],
      "additionalProperties": false
    },
    "ImageCrop": {
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "l": {
              "type": "number"
            },
            "t": {
              "type": "number"
            },
            "r": {
              "type": "number"
            },
            "b": {
              "type": "number"
            }
          },
          "required": [
            "b",
            "l",
            "r",
            "t"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "SetGeometryCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetGeometry"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "geometry": {
          "anyOf": [
            {
              "$ref": "#/definitions/CustomGeometry"
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复来源几何；预设形状必须先走显式自由形状转换命令。"
        }
      },
      "required": [
        "type",
        "id",
        "geometry"
      ],
      "additionalProperties": false
    },
    "ConvertToCustomGeometryCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "ConvertToCustomGeometry"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "SetPresetCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetPreset"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "preset": {
          "type": "string",
          "description": "切换预设会按规范清空旧 avLst；其它形状属性不进入该命令。"
        }
      },
      "required": [
        "type",
        "id",
        "preset"
      ],
      "additionalProperties": false
    },
    "SetAdjCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetAdj"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "name": {
          "type": "string"
        },
        "value": {
          "type": "number"
        }
      },
      "required": [
        "type",
        "id",
        "name",
        "value"
      ],
      "additionalProperties": false
    },
    "AddTableCommand": {
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "slideId": {
              "$ref": "#/definitions/SlideId"
            },
            "type": {
              "type": "string",
              "const": "AddTable"
            },
            "rows": {
              "type": "number"
            },
            "cols": {
              "type": "number"
            },
            "rect": {
              "type": "object",
              "properties": {
                "x": {
                  "type": "number"
                },
                "y": {
                  "type": "number"
                },
                "w": {
                  "type": "number"
                },
                "h": {
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y",
                "w",
                "h"
              ],
              "additionalProperties": false
            },
            "placeholderId": {
              "$ref": "#/definitions/ElementId",
              "description": "空内容占位符可由同一历史单元原子替换。"
            }
          },
          "required": [
            "cols",
            "rect",
            "rows",
            "slideId",
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "target": {
              "$ref": "#/definitions/DesignTarget"
            },
            "type": {
              "type": "string",
              "const": "AddTable"
            },
            "rows": {
              "type": "number"
            },
            "cols": {
              "type": "number"
            },
            "rect": {
              "type": "object",
              "properties": {
                "x": {
                  "type": "number"
                },
                "y": {
                  "type": "number"
                },
                "w": {
                  "type": "number"
                },
                "h": {
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y",
                "w",
                "h"
              ],
              "additionalProperties": false
            },
            "placeholderId": {
              "$ref": "#/definitions/ElementId",
              "description": "空内容占位符可由同一历史单元原子替换。"
            }
          },
          "required": [
            "cols",
            "rect",
            "rows",
            "target",
            "type"
          ]
        }
      ]
    },
    "AddSlideCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "AddSlide"
        },
        "layoutId": {
          "type": "string"
        },
        "at": {
          "type": "object",
          "properties": {
            "after": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SlideId"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "after"
          ],
          "additionalProperties": false,
          "description": "null 表示插入到第一位；稳定页身份比瞬时数组下标更适合框架与协同边界。"
        }
      },
      "required": [
        "type",
        "layoutId",
        "at"
      ],
      "additionalProperties": false
    },
    "MoveSlideCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "MoveSlide"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        },
        "at": {
          "type": "object",
          "properties": {
            "after": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SlideId"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "after"
          ],
          "additionalProperties": false,
          "description": "null 表示置首；稳定身份锚点避免页下标在插入后漂移。"
        }
      },
      "required": [
        "type",
        "id",
        "at"
      ],
      "additionalProperties": false
    },
    "RemoveSlideCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RemoveSlide"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "DuplicateSlideCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "DuplicateSlide"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "EditTextCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "EditText"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "ops": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TextEditOp"
          },
          "description": "操作按数组顺序作用于前一个操作的结果，便于 beforeinput 批量提交。"
        }
      },
      "required": [
        "type",
        "id",
        "ops"
      ],
      "additionalProperties": false
    },
    "TextEditOp": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "replace"
            },
            "from": {
              "$ref": "#/definitions/TextPosition"
            },
            "to": {
              "$ref": "#/definitions/TextPosition"
            },
            "text": {
              "type": "string"
            }
          },
          "required": [
            "type",
            "from",
            "to",
            "text"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "splitParagraph"
            },
            "at": {
              "$ref": "#/definitions/TextPosition"
            }
          },
          "required": [
            "type",
            "at"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "insertLineBreak"
            },
            "at": {
              "$ref": "#/definitions/TextPosition"
            }
          },
          "required": [
            "type",
            "at"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "replaceFragment"
            },
            "from": {
              "$ref": "#/definitions/TextPosition"
            },
            "to": {
              "$ref": "#/definitions/TextPosition"
            },
            "fragment": {
              "$ref": "#/definitions/TextFragment"
            }
          },
          "required": [
            "type",
            "from",
            "to",
            "fragment"
          ],
          "additionalProperties": false
        }
      ]
    },
    "TextFragment": {
      "type": "object",
      "properties": {
        "paragraphs": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TextFragmentParagraph"
          }
        }
      },
      "required": [
        "paragraphs"
      ],
      "additionalProperties": false
    },
    "TextFragmentParagraph": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "marks": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/TextFragmentMark"
          }
        },
        "bullet": {
          "$ref": "#/definitions/ParagraphBullet",
          "description": "只有复制了完整段落时存在；局部文字不会意外带走列表语义。"
        }
      },
      "required": [
        "text",
        "marks"
      ],
      "additionalProperties": false
    },
    "TextFragmentMark": {
      "type": "object",
      "properties": {
        "from": {
          "type": "number"
        },
        "to": {
          "type": "number"
        },
        "props": {
          "$ref": "#/definitions/RunPropertyOverrides"
        }
      },
      "required": [
        "from",
        "to",
        "props"
      ],
      "additionalProperties": false,
      "description": "外部富文本进入模型前的最小白名单；不允许携带 OOXML 来源或 DOM 身份。"
    },
    "RunPropertyOverrides": {
      "type": "object",
      "properties": {
        "font": {
          "type": [
            "string",
            "null"
          ]
        },
        "size": {
          "type": [
            "number",
            "null"
          ]
        },
        "color": {
          "type": [
            "string",
            "null"
          ]
        },
        "b": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "i": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "u": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "strike": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "underline": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextUnderlineStyle"
            },
            {
              "type": "null"
            }
          ],
          "description": "精确样式优先；不能与对应的旧布尔字段同时传入。"
        },
        "strikeType": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextStrikeStyle"
            },
            {
              "type": "null"
            }
          ]
        },
        "highlight": {
          "type": [
            "string",
            "null"
          ]
        },
        "spacing": {
          "type": [
            "number",
            "null"
          ]
        },
        "caps": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextCapsStyle"
            },
            {
              "type": "null"
            }
          ]
        },
        "baseline": {
          "type": [
            "number",
            "null"
          ]
        },
        "link": {
          "anyOf": [
            {
              "$ref": "#/definitions/LinkOverride"
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复来源；none 明确去掉选区链接。"
        }
      },
      "additionalProperties": false
    },
    "LinkOverride": {
      "anyOf": [
        {
          "$ref": "#/definitions/LinkTarget"
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "none"
            }
          },
          "required": [
            "kind"
          ],
          "additionalProperties": false
        }
      ]
    },
    "LinkTarget": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "external"
            },
            "href": {
              "type": "string"
            }
          },
          "required": [
            "kind",
            "href"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "slide"
            },
            "slideId": {
              "$ref": "#/definitions/SlideId"
            }
          },
          "required": [
            "kind",
            "slideId"
          ],
          "additionalProperties": false
        }
      ]
    },
    "ParagraphBullet": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "const": "none"
            }
          },
          "required": [
            "kind"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "$ref": "#/definitions/ParagraphBulletSize"
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "char"
            },
            "char": {
              "type": "string"
            }
          },
          "required": [
            "char",
            "kind"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "$ref": "#/definitions/ParagraphBulletSize"
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "autoNum"
            },
            "type": {
              "$ref": "#/definitions/ParagraphAutoNumberType"
            },
            "startAt": {
              "type": "number"
            }
          },
          "required": [
            "kind",
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "$ref": "#/definitions/ParagraphBulletSize"
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "blip"
            },
            "image": {
              "type": "object",
              "properties": {
                "src": {
                  "type": "string"
                }
              },
              "required": [
                "src"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "image",
            "kind"
          ]
        }
      ]
    },
    "ParagraphBulletSize": {
      "type": "object",
      "properties": {
        "kind": {
          "type": "string",
          "enum": [
            "percent",
            "points"
          ]
        },
        "value": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "value"
      ],
      "additionalProperties": false
    },
    "ParagraphAutoNumberType": {
      "type": "string",
      "enum": [
        "alphaLcParenBoth",
        "alphaLcParenR",
        "alphaLcPeriod",
        "alphaUcParenBoth",
        "alphaUcParenR",
        "alphaUcPeriod",
        "arabic1Minus",
        "arabic2Minus",
        "arabicDbPeriod",
        "arabicDbPlain",
        "arabicParenBoth",
        "arabicParenR",
        "arabicPeriod",
        "arabicPlain",
        "circleNumDbPlain",
        "circleNumWdBlackPlain",
        "circleNumWdWhitePlain",
        "ea1ChsPeriod",
        "ea1ChsPlain",
        "ea1ChtPeriod",
        "ea1ChtPlain",
        "ea1JpnChsDbPeriod",
        "ea1JpnKorPeriod",
        "ea1JpnKorPlain",
        "hebrew2Minus",
        "hindiAlpha1Period",
        "hindiAlphaPeriod",
        "hindiNumParenR",
        "hindiNumPeriod",
        "romanLcParenBoth",
        "romanLcParenR",
        "romanLcPeriod",
        "romanUcParenBoth",
        "romanUcParenR",
        "romanUcPeriod",
        "thaiAlphaParenBoth",
        "thaiAlphaParenR",
        "thaiAlphaPeriod",
        "thaiNumParenBoth",
        "thaiNumParenR",
        "thaiNumPeriod"
      ]
    },
    "SetRunPropsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetRunProps"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "range": {
          "$ref": "#/definitions/TextRange"
        },
        "props": {
          "$ref": "#/definitions/RunPropertyOverrides"
        }
      },
      "required": [
        "type",
        "id",
        "range",
        "props"
      ],
      "additionalProperties": false
    },
    "ClearFormatCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "ClearFormat"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "range": {
          "$ref": "#/definitions/TextRange"
        }
      },
      "required": [
        "type",
        "id",
        "range"
      ],
      "additionalProperties": false
    },
    "SetParaPropsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetParaProps"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "range": {
          "$ref": "#/definitions/TextRange"
        },
        "props": {
          "$ref": "#/definitions/ParagraphPropertyInput"
        }
      },
      "required": [
        "type",
        "id",
        "range",
        "props"
      ],
      "additionalProperties": false
    },
    "ParagraphPropertyInput": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "bullet": {
          "anyOf": [
            {
              "$ref": "#/definitions/ParagraphBulletInput"
            },
            {
              "type": "null"
            }
          ]
        },
        "level": {
          "type": [
            "number",
            "null"
          ]
        },
        "align": {
          "type": [
            "string",
            "null"
          ],
          "enum": [
            "left",
            "center",
            "right",
            "justify",
            null
          ]
        },
        "lineHeight": {
          "type": [
            "number",
            "null"
          ]
        },
        "spaceBefore": {
          "type": [
            "number",
            "null"
          ]
        },
        "spaceAfter": {
          "type": [
            "number",
            "null"
          ]
        },
        "marginLeft": {
          "type": [
            "number",
            "null"
          ]
        },
        "indent": {
          "type": [
            "number",
            "null"
          ]
        }
      }
    },
    "ParagraphBulletInput": {
      "anyOf": [
        {
          "$ref": "#/definitions/ParagraphBullet"
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "color": {
              "type": [
                "string",
                "null"
              ]
            },
            "font": {
              "type": [
                "string",
                "null"
              ]
            },
            "size": {
              "anyOf": [
                {
                  "$ref": "#/definitions/ParagraphBulletSize"
                },
                {
                  "type": "null"
                }
              ]
            },
            "kind": {
              "type": "string",
              "const": "blip"
            },
            "image": {
              "type": "object",
              "properties": {
                "bytes": {
                  "type": "object",
                  "properties": {
                    "BYTES_PER_ELEMENT": {
                      "type": "number"
                    },
                    "buffer": {
                      "type": "object",
                      "properties": {
                        "byteLength": {
                          "type": "number"
                        }
                      },
                      "required": [
                        "byteLength"
                      ],
                      "additionalProperties": false
                    },
                    "byteLength": {
                      "type": "number"
                    },
                    "byteOffset": {
                      "type": "number"
                    },
                    "length": {
                      "type": "number"
                    }
                  },
                  "required": [
                    "BYTES_PER_ELEMENT",
                    "buffer",
                    "byteLength",
                    "byteOffset",
                    "length"
                  ],
                  "additionalProperties": {
                    "type": "number"
                  }
                },
                "mime": {
                  "type": "string",
                  "enum": [
                    "image/png",
                    "image/jpeg",
                    "image/gif",
                    "image/webp"
                  ]
                }
              },
              "required": [
                "bytes",
                "mime"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "image",
            "kind"
          ]
        }
      ]
    },
    "AddSectionCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "AddSection"
        },
        "name": {
          "type": "string"
        },
        "slideIds": {
          "type": "array",
          "items": {
            "$ref": "#/definitions/SlideId"
          }
        },
        "at": {
          "type": "object",
          "properties": {
            "after": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SectionId"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "after"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "type",
        "name",
        "slideIds",
        "at"
      ],
      "additionalProperties": false
    },
    "SectionId": {
      "type": "string"
    },
    "RenameSectionCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RenameSection"
        },
        "id": {
          "$ref": "#/definitions/SectionId"
        },
        "name": {
          "type": "string"
        }
      },
      "required": [
        "type",
        "id",
        "name"
      ],
      "additionalProperties": false
    },
    "MoveSectionCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "MoveSection"
        },
        "id": {
          "$ref": "#/definitions/SectionId"
        },
        "at": {
          "type": "object",
          "properties": {
            "after": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SectionId"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "after"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "type",
        "id",
        "at"
      ],
      "additionalProperties": false
    },
    "RemoveSectionCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RemoveSection"
        },
        "id": {
          "$ref": "#/definitions/SectionId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "SetSlideSizeCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetSlideSize"
        },
        "w": {
          "type": [
            "number",
            "null"
          ],
          "description": "null 恢复对应来源尺寸。"
        },
        "h": {
          "type": [
            "number",
            "null"
          ]
        },
        "fit": {
          "type": "string",
          "enum": [
            "none",
            "ensureFit"
          ],
          "description": "默认仅改画布；ensureFit 需先注册"
        }
      },
      "required": [
        "type",
        "w",
        "h"
      ],
      "additionalProperties": false
    },
    "FitTextShapeCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "FitTextShape"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "SetBodyPropsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetBodyProps"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellAddress"
        },
        "props": {
          "$ref": "#/definitions/TextBodyPropertyOverrides"
        }
      },
      "required": [
        "type",
        "id",
        "props"
      ],
      "additionalProperties": false
    },
    "TextBodyPropertyOverrides": {
      "type": "object",
      "properties": {
        "anchor": {
          "type": [
            "string",
            "null"
          ],
          "enum": [
            "top",
            "middle",
            "bottom",
            null
          ]
        },
        "insets": {
          "anyOf": [
            {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 4,
              "maxItems": 4
            },
            {
              "type": "null"
            }
          ]
        },
        "wrap": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "vert": {
          "anyOf": [
            {
              "type": "object",
              "properties": {}
            },
            {
              "type": "object",
              "properties": {}
            },
            {
              "type": "object",
              "properties": {}
            },
            {
              "type": "object",
              "properties": {}
            },
            {
              "type": "null"
            }
          ]
        },
        "anchorCtr": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "columns": {
          "type": [
            "number",
            "null"
          ]
        },
        "columnGap": {
          "type": [
            "number",
            "null"
          ]
        },
        "autoFit": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextBodyAutoFit"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "additionalProperties": false
    },
    "TextBodyAutoFit": {
      "type": "string",
      "enum": [
        "none",
        "normal",
        "shape"
      ]
    },
    "InsertRowCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "InsertRow"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "at": {
          "type": "object",
          "properties": {
            "before": {
              "anyOf": [
                {
                  "$ref": "#/definitions/TableRowId"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "before"
          ],
          "additionalProperties": false,
          "description": "省略仍兼容尾部追加；null 也表示尾部。"
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "TableRowId": {
      "type": "string"
    },
    "InsertColumnCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "InsertColumn"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "at": {
          "type": "object",
          "properties": {
            "before": {
              "anyOf": [
                {
                  "$ref": "#/definitions/TableColumnId"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "before"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "TableColumnId": {
      "type": "string"
    },
    "RemoveRowCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RemoveRow"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "row": {
          "$ref": "#/definitions/TableRowId"
        }
      },
      "required": [
        "type",
        "id",
        "row"
      ],
      "additionalProperties": false
    },
    "RemoveColumnCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RemoveColumn"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "column": {
          "$ref": "#/definitions/TableColumnId"
        }
      },
      "required": [
        "type",
        "id",
        "column"
      ],
      "additionalProperties": false
    },
    "SetRowHeightCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetRowHeight"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "row": {
          "$ref": "#/definitions/TableRowId"
        },
        "height": {
          "type": "number"
        }
      },
      "required": [
        "type",
        "id",
        "row",
        "height"
      ],
      "additionalProperties": false
    },
    "SetColumnWidthCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetColumnWidth"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "column": {
          "$ref": "#/definitions/TableColumnId"
        },
        "width": {
          "type": "number"
        }
      },
      "required": [
        "type",
        "id",
        "column",
        "width"
      ],
      "additionalProperties": false
    },
    "MergeCellsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "MergeCells"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "from": {
          "$ref": "#/definitions/TableCellRef"
        },
        "to": {
          "$ref": "#/definitions/TableCellRef"
        }
      },
      "required": [
        "type",
        "id",
        "from",
        "to"
      ],
      "additionalProperties": false
    },
    "TableCellRef": {
      "type": "object",
      "properties": {
        "row": {
          "$ref": "#/definitions/TableRowId"
        },
        "column": {
          "$ref": "#/definitions/TableColumnId"
        }
      },
      "required": [
        "row",
        "column"
      ],
      "additionalProperties": false
    },
    "SplitCellCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SplitCell"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellRef"
        }
      },
      "required": [
        "type",
        "id",
        "cell"
      ],
      "additionalProperties": false
    },
    "SetCellPropsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetCellProps"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "cell": {
          "$ref": "#/definitions/TableCellRef"
        },
        "props": {
          "type": "object",
          "properties": {
            "fill": {
              "anyOf": [
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "solid"
                    },
                    "color": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "color"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "gradient"
                    },
                    "angle": {
                      "type": "number"
                    },
                    "stops": {
                      "type": "array",
                      "items": {
                        "$ref": "#/definitions/GradientStop"
                      }
                    },
                    "radial": {
                      "type": "boolean"
                    },
                    "radialPath": {
                      "type": "string",
                      "enum": [
                        "circle",
                        "rect",
                        "shape"
                      ],
                      "description": "DrawingML a:path@path；缺省按 'circle' 处理。"
                    },
                    "fillToRect": {
                      "$ref": "#/definitions/GradientRect",
                      "description": "DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。"
                    },
                    "tileRect": {
                      "$ref": "#/definitions/GradientRect",
                      "description": "DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。"
                    }
                  },
                  "required": [
                    "type",
                    "angle",
                    "stops"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "pattern"
                    },
                    "fg": {
                      "type": "string"
                    },
                    "bg": {
                      "type": "string"
                    },
                    "preset": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "fg",
                    "bg",
                    "preset"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "none"
                    }
                  },
                  "required": [
                    "type"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "null"
                }
              ]
            },
            "borders": {
              "anyOf": [
                {
                  "$ref": "#/definitions/CellBorders"
                },
                {
                  "type": "null"
                }
              ]
            },
            "margins": {
              "anyOf": [
                {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 4,
                  "maxItems": 4
                },
                {
                  "type": "null"
                }
              ]
            },
            "vAlign": {
              "type": [
                "string",
                "null"
              ],
              "enum": [
                "top",
                "middle",
                "bottom",
                null
              ]
            },
            "vert": {
              "anyOf": [
                {
                  "$ref": "#/definitions/TextVert",
                  "description": "竖排文字方向"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "additionalProperties": false
        }
      },
      "required": [
        "type",
        "id",
        "cell",
        "props"
      ],
      "additionalProperties": false
    },
    "SetFillCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetFill"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "fill": {
          "anyOf": [
            {
              "type": "object",
              "properties": {
                "type": {
                  "type": "string",
                  "const": "solid"
                },
                "color": {
                  "type": "string"
                }
              },
              "required": [
                "type",
                "color"
              ],
              "additionalProperties": false
            },
            {
              "type": "object",
              "properties": {
                "type": {
                  "type": "string",
                  "const": "gradient"
                },
                "angle": {
                  "type": "number"
                },
                "stops": {
                  "type": "array",
                  "items": {
                    "$ref": "#/definitions/GradientStop"
                  }
                },
                "radial": {
                  "type": "boolean"
                },
                "radialPath": {
                  "type": "string",
                  "enum": [
                    "circle",
                    "rect",
                    "shape"
                  ],
                  "description": "DrawingML a:path@path；缺省按 'circle' 处理。"
                },
                "fillToRect": {
                  "$ref": "#/definitions/GradientRect",
                  "description": "DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。"
                },
                "tileRect": {
                  "$ref": "#/definitions/GradientRect",
                  "description": "DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。"
                }
              },
              "required": [
                "type",
                "angle",
                "stops"
              ],
              "additionalProperties": false
            },
            {
              "type": "object",
              "properties": {
                "type": {
                  "type": "string",
                  "const": "pattern"
                },
                "fg": {
                  "type": "string"
                },
                "bg": {
                  "type": "string"
                },
                "preset": {
                  "type": "string"
                }
              },
              "required": [
                "type",
                "fg",
                "bg",
                "preset"
              ],
              "additionalProperties": false
            },
            {
              "type": "object",
              "properties": {
                "type": {
                  "type": "string",
                  "const": "none"
                }
              },
              "required": [
                "type"
              ],
              "additionalProperties": false
            },
            {
              "type": "null"
            }
          ],
          "description": "null 删除直接覆盖；显式无填充使用 { type: 'none' }。"
        }
      },
      "required": [
        "type",
        "id",
        "fill"
      ],
      "additionalProperties": false
    },
    "SetStrokeCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetStroke"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "stroke": {
          "anyOf": [
            {
              "$ref": "#/definitions/Stroke"
            },
            {
              "type": "object",
              "properties": {
                "type": {
                  "type": "string",
                  "const": "none"
                }
              },
              "required": [
                "type"
              ],
              "additionalProperties": false
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复来源；{type:'none'} 形成显式无描边。"
        }
      },
      "required": [
        "type",
        "id",
        "stroke"
      ],
      "additionalProperties": false
    },
    "SetEffectsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetEffects"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "effects": {
          "anyOf": [
            {
              "$ref": "#/definitions/Effects"
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复继承；空对象明确写出无效果。"
        }
      },
      "required": [
        "type",
        "id",
        "effects"
      ],
      "additionalProperties": false
    },
    "SetLinkCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetLink"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "target": {
          "anyOf": [
            {
              "$ref": "#/definitions/LinkTarget"
            },
            {
              "type": "object",
              "properties": {
                "kind": {
                  "type": "string",
                  "const": "none"
                }
              },
              "required": [
                "kind"
              ],
              "additionalProperties": false
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复来源；{kind:'none'} 明确移除当前元素链接。"
        }
      },
      "required": [
        "type",
        "id",
        "target"
      ],
      "additionalProperties": false
    },
    "SetBackgroundCommand": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "SetBackground"
            },
            "id": {
              "$ref": "#/definitions/SlideId"
            },
            "fill": {
              "anyOf": [
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "solid"
                    },
                    "color": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "color"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "gradient"
                    },
                    "angle": {
                      "type": "number"
                    },
                    "stops": {
                      "type": "array",
                      "items": {
                        "$ref": "#/definitions/GradientStop"
                      }
                    },
                    "radial": {
                      "type": "boolean"
                    },
                    "radialPath": {
                      "type": "string",
                      "enum": [
                        "circle",
                        "rect",
                        "shape"
                      ],
                      "description": "DrawingML a:path@path；缺省按 'circle' 处理。"
                    },
                    "fillToRect": {
                      "$ref": "#/definitions/GradientRect",
                      "description": "DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。"
                    },
                    "tileRect": {
                      "$ref": "#/definitions/GradientRect",
                      "description": "DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。"
                    }
                  },
                  "required": [
                    "type",
                    "angle",
                    "stops"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "pattern"
                    },
                    "fg": {
                      "type": "string"
                    },
                    "bg": {
                      "type": "string"
                    },
                    "preset": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "fg",
                    "bg",
                    "preset"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "none"
                    }
                  },
                  "required": [
                    "type"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "null"
                }
              ],
              "description": "null 恢复来源；显式无背景使用 { type: 'none' }。"
            }
          },
          "required": [
            "type",
            "id",
            "fill"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "SetBackground"
            },
            "target": {
              "$ref": "#/definitions/DesignTarget"
            },
            "fill": {
              "anyOf": [
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "solid"
                    },
                    "color": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "color"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "gradient"
                    },
                    "angle": {
                      "type": "number"
                    },
                    "stops": {
                      "type": "array",
                      "items": {
                        "$ref": "#/definitions/GradientStop"
                      }
                    },
                    "radial": {
                      "type": "boolean"
                    },
                    "radialPath": {
                      "type": "string",
                      "enum": [
                        "circle",
                        "rect",
                        "shape"
                      ],
                      "description": "DrawingML a:path@path；缺省按 'circle' 处理。"
                    },
                    "fillToRect": {
                      "$ref": "#/definitions/GradientRect",
                      "description": "DrawingML a:path/a:fillToRect；定义径向渐变焦点矩形。"
                    },
                    "tileRect": {
                      "$ref": "#/definitions/GradientRect",
                      "description": "DrawingML a:gradFill/a:tileRect；定义渐变铺展区域相对框。"
                    }
                  },
                  "required": [
                    "type",
                    "angle",
                    "stops"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "pattern"
                    },
                    "fg": {
                      "type": "string"
                    },
                    "bg": {
                      "type": "string"
                    },
                    "preset": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "fg",
                    "bg",
                    "preset"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "none"
                    }
                  },
                  "required": [
                    "type"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "null"
                }
              ],
              "description": "null 恢复来源；版式背景不接受图片，避免隐式扩张 OPC 资源闭包。"
            }
          },
          "required": [
            "type",
            "target",
            "fill"
          ],
          "additionalProperties": false
        }
      ]
    },
    "SetBackgroundCropCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetBackgroundCrop"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        },
        "crop": {
          "anyOf": [
            {
              "$ref": "#/definitions/ImageCrop"
            },
            {
              "type": "null"
            }
          ],
          "description": "null 只清除裁剪，仍保留当前图片背景。"
        }
      },
      "required": [
        "type",
        "id",
        "crop"
      ],
      "additionalProperties": false
    },
    "SetHiddenCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetHidden"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        },
        "v": {
          "type": [
            "boolean",
            "null"
          ],
          "description": "null 恢复来源；false 可覆盖来源隐藏页。"
        }
      },
      "required": [
        "type",
        "id",
        "v"
      ],
      "additionalProperties": false
    },
    "SetTransitionCommand": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "SetTransition"
            },
            "id": {
              "$ref": "#/definitions/SlideId"
            },
            "t": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SlideTransitionInput"
                },
                {
                  "type": "null"
                }
              ],
              "description": "null 恢复来源；type=none 明确关闭切换。"
            }
          },
          "required": [
            "type",
            "id",
            "t"
          ],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "SetTransition"
            },
            "target": {
              "$ref": "#/definitions/LayoutDesignTarget"
            },
            "t": {
              "anyOf": [
                {
                  "$ref": "#/definitions/SlideTransitionInput"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "type",
            "target",
            "t"
          ],
          "additionalProperties": false
        }
      ]
    },
    "SlideTransitionInput": {
      "type": "object",
      "properties": {
        "type": {
          "$ref": "#/definitions/TransitionType"
        },
        "durationMs": {
          "type": "number",
          "description": "none 省略；其余省略时采用 750ms。"
        },
        "dir": {
          "type": "string"
        },
        "advanceAfterMs": {
          "type": "number",
          "description": "SetTransition 省略时保留当前页面计时；显式传值才更新。"
        },
        "morphBy": {
          "type": "string",
          "enum": [
            "byObject",
            "byWord",
            "byChar"
          ],
          "description": "morph 的粒度（p159:morph@option）；按字/词拆分我们不做，一律按对象处理"
        }
      },
      "required": [
        "type"
      ],
      "additionalProperties": false
    },
    "TransitionType": {
      "type": "string",
      "enum": [
        "none",
        "fade",
        "cut",
        "push",
        "pull",
        "cover",
        "wipe",
        "split",
        "zoom",
        "dissolve",
        "checker",
        "blinds",
        "comb",
        "wheel",
        "circle",
        "diamond",
        "plus",
        "wedge",
        "newsflash",
        "randomBar",
        "strips",
        "vortex",
        "switch",
        "flip",
        "ripple",
        "honeycomb",
        "glitter",
        "warp",
        "flythrough",
        "flash",
        "shred",
        "reveal",
        "wheelReverse",
        "ferris",
        "gallery",
        "conveyor",
        "pan",
        "doors",
        "window",
        "prism",
        "morph"
      ]
    },
    "SetAnimationsCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetAnimations"
        },
        "slideId": {
          "$ref": "#/definitions/SlideId"
        },
        "steps": {
          "anyOf": [
            {
              "type": "array",
              "items": {
                "$ref": "#/definitions/EditAnimationStep"
              }
            },
            {
              "type": "null"
            }
          ],
          "description": "null 恢复来源；空列表明确移除页面动画。"
        }
      },
      "required": [
        "type",
        "slideId",
        "steps"
      ],
      "additionalProperties": false
    },
    "EditAnimationStep": {
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "entrance",
                "exit"
              ]
            },
            "effect": {
              "type": "string",
              "enum": [
                "appear",
                "fade",
                "dissolve"
              ]
            },
            "target": {
              "$ref": "#/definitions/ElementId"
            },
            "trigger": {
              "type": "string",
              "enum": [
                "click",
                "withPrev",
                "afterPrev"
              ]
            },
            "delayMs": {
              "type": "number"
            },
            "durationMs": {
              "type": "number"
            }
          },
          "required": [
            "delayMs",
            "durationMs",
            "effect",
            "kind",
            "target",
            "trigger"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "entrance",
                "exit"
              ]
            },
            "effect": {
              "type": "string",
              "enum": [
                "fly",
                "wipe"
              ]
            },
            "dir": {
              "type": "string",
              "enum": [
                "l",
                "r",
                "u",
                "d"
              ]
            },
            "target": {
              "$ref": "#/definitions/ElementId"
            },
            "trigger": {
              "type": "string",
              "enum": [
                "click",
                "withPrev",
                "afterPrev"
              ]
            },
            "delayMs": {
              "type": "number"
            },
            "durationMs": {
              "type": "number"
            }
          },
          "required": [
            "delayMs",
            "durationMs",
            "effect",
            "kind",
            "target",
            "trigger"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "entrance",
                "exit"
              ]
            },
            "effect": {
              "type": "string",
              "const": "zoom"
            },
            "dir": {
              "type": "string",
              "enum": [
                "in",
                "out"
              ]
            },
            "target": {
              "$ref": "#/definitions/ElementId"
            },
            "trigger": {
              "type": "string",
              "enum": [
                "click",
                "withPrev",
                "afterPrev"
              ]
            },
            "delayMs": {
              "type": "number"
            },
            "durationMs": {
              "type": "number"
            }
          },
          "required": [
            "delayMs",
            "durationMs",
            "effect",
            "kind",
            "target",
            "trigger"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "kind": {
              "type": "string",
              "const": "emphasis"
            },
            "effect": {
              "$ref": "#/definitions/EmphasisAnimationEffect"
            },
            "target": {
              "$ref": "#/definitions/ElementId"
            },
            "trigger": {
              "type": "string",
              "enum": [
                "click",
                "withPrev",
                "afterPrev"
              ]
            },
            "delayMs": {
              "type": "number"
            },
            "durationMs": {
              "type": "number"
            }
          },
          "required": [
            "delayMs",
            "durationMs",
            "effect",
            "kind",
            "target",
            "trigger"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "kind": {
              "type": "string",
              "const": "motion"
            },
            "motionPath": {
              "type": "array",
              "items": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              }
            },
            "target": {
              "$ref": "#/definitions/ElementId"
            },
            "trigger": {
              "type": "string",
              "enum": [
                "click",
                "withPrev",
                "afterPrev"
              ]
            },
            "delayMs": {
              "type": "number"
            },
            "durationMs": {
              "type": "number"
            }
          },
          "required": [
            "delayMs",
            "durationMs",
            "kind",
            "motionPath",
            "target",
            "trigger"
          ]
        }
      ]
    },
    "EmphasisAnimationEffect": {
      "type": "string",
      "enum": [
        "spin",
        "grow"
      ]
    },
    "SetLayoutCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetLayout"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        },
        "layoutId": {
          "type": "string"
        }
      },
      "required": [
        "type",
        "id",
        "layoutId"
      ],
      "additionalProperties": false
    },
    "SetNotesCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetNotes"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        },
        "text": {
          "type": "string"
        }
      },
      "required": [
        "type",
        "id",
        "text"
      ],
      "additionalProperties": false
    },
    "SetTableStyleCommand": {
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "styleId": {
              "type": "null"
            },
            "type": {
              "type": "string",
              "const": "SetTableStyle"
            },
            "id": {
              "$ref": "#/definitions/ElementId"
            }
          },
          "required": [
            "id",
            "styleId",
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "firstRow": {
              "type": "boolean"
            },
            "lastRow": {
              "type": "boolean"
            },
            "bandRow": {
              "type": "boolean"
            },
            "firstCol": {
              "type": "boolean"
            },
            "lastCol": {
              "type": "boolean"
            },
            "bandCol": {
              "type": "boolean"
            },
            "styleId": {
              "type": "string"
            },
            "type": {
              "type": "string",
              "const": "SetTableStyle"
            },
            "id": {
              "$ref": "#/definitions/ElementId"
            }
          },
          "required": [
            "bandCol",
            "bandRow",
            "firstCol",
            "firstRow",
            "id",
            "lastCol",
            "lastRow",
            "styleId",
            "type"
          ]
        }
      ]
    },
    "SetThemeCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetTheme"
        },
        "id": {
          "type": "string"
        },
        "clrScheme": {
          "type": "object",
          "properties": {
            "dk1": {
              "type": [
                "string",
                "null"
              ]
            },
            "lt1": {
              "type": [
                "string",
                "null"
              ]
            },
            "dk2": {
              "type": [
                "string",
                "null"
              ]
            },
            "lt2": {
              "type": [
                "string",
                "null"
              ]
            },
            "accent1": {
              "type": [
                "string",
                "null"
              ]
            },
            "accent2": {
              "type": [
                "string",
                "null"
              ]
            },
            "accent3": {
              "type": [
                "string",
                "null"
              ]
            },
            "accent4": {
              "type": [
                "string",
                "null"
              ]
            },
            "accent5": {
              "type": [
                "string",
                "null"
              ]
            },
            "accent6": {
              "type": [
                "string",
                "null"
              ]
            },
            "hlink": {
              "type": [
                "string",
                "null"
              ]
            },
            "folHlink": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false,
          "description": "null 恢复该槽的来源值；未出现的槽保持当前覆盖。"
        },
        "fontScheme": {
          "type": "object",
          "properties": {
            "major": {
              "$ref": "#/definitions/ThemeFontCommandValue"
            },
            "minor": {
              "$ref": "#/definitions/ThemeFontCommandValue"
            }
          },
          "additionalProperties": false
        }
      },
      "required": [
        "type",
        "id"
      ],
      "additionalProperties": false
    },
    "ThemeFontCommandValue": {
      "type": "object",
      "properties": {
        "latin": {
          "type": [
            "string",
            "null"
          ]
        },
        "ea": {
          "type": [
            "string",
            "null"
          ]
        },
        "cs": {
          "type": [
            "string",
            "null"
          ]
        },
        "scripts": {
          "type": "object",
          "additionalProperties": {
            "type": [
              "string",
              "null"
            ]
          }
        }
      },
      "additionalProperties": false
    },
    "SetMasterTextStyleCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetMasterTextStyle"
        },
        "target": {
          "$ref": "#/definitions/MasterDesignTarget"
        },
        "category": {
          "$ref": "#/definitions/MasterTextCategory"
        },
        "level": {
          "type": "number"
        },
        "paragraph": {
          "$ref": "#/definitions/MasterParagraphPropertyInput",
          "description": "null 字段恢复母版来源；level 由命令路径决定，不能在段落值里重复声明。"
        },
        "run": {
          "$ref": "#/definitions/MasterRunPropertyOverrides",
          "description": "母版默认字符样式不承载超链接。"
        }
      },
      "required": [
        "type",
        "target",
        "category",
        "level"
      ],
      "additionalProperties": false
    },
    "MasterTextCategory": {
      "type": "string",
      "enum": [
        "title",
        "body",
        "other"
      ]
    },
    "MasterParagraphPropertyInput": {
      "type": "object",
      "properties": {
        "align": {
          "type": [
            "string",
            "null"
          ],
          "enum": [
            "left",
            "center",
            "right",
            "justify",
            null
          ]
        },
        "lineHeight": {
          "type": [
            "number",
            "null"
          ]
        },
        "spaceBefore": {
          "type": [
            "number",
            "null"
          ]
        },
        "spaceAfter": {
          "type": [
            "number",
            "null"
          ]
        },
        "marginLeft": {
          "type": [
            "number",
            "null"
          ]
        },
        "indent": {
          "type": [
            "number",
            "null"
          ]
        },
        "bullet": {
          "anyOf": [
            {
              "$ref": "#/definitions/ParagraphBulletInput"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "additionalProperties": false
    },
    "MasterRunPropertyOverrides": {
      "type": "object",
      "properties": {
        "font": {
          "type": [
            "string",
            "null"
          ]
        },
        "size": {
          "type": [
            "number",
            "null"
          ]
        },
        "color": {
          "type": [
            "string",
            "null"
          ]
        },
        "b": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "i": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "u": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "strike": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "underline": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextUnderlineStyle"
            },
            {
              "type": "null"
            }
          ],
          "description": "精确样式优先；不能与对应的旧布尔字段同时传入。"
        },
        "strikeType": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextStrikeStyle"
            },
            {
              "type": "null"
            }
          ]
        },
        "highlight": {
          "type": [
            "string",
            "null"
          ]
        },
        "spacing": {
          "type": [
            "number",
            "null"
          ]
        },
        "caps": {
          "anyOf": [
            {
              "$ref": "#/definitions/TextCapsStyle"
            },
            {
              "type": "null"
            }
          ]
        },
        "baseline": {
          "type": [
            "number",
            "null"
          ]
        }
      },
      "additionalProperties": false
    },
    "RemoveEmbeddedFontCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "RemoveEmbeddedFont"
        },
        "hash": {
          "type": "string",
          "description": "登记时返回的资源哈希"
        }
      },
      "required": [
        "type",
        "hash"
      ],
      "additionalProperties": false
    },
    "AddImageCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "AddImage"
        },
        "placeholderId": {
          "$ref": "#/definitions/ElementId",
          "description": "空图片占位符可由同一历史单元原子替换。"
        },
        "bytes": {
          "type": "string"
        },
        "mime": {
          "type": "string",
          "enum": [
            "image/png",
            "image/jpeg",
            "image/gif",
            "image/webp"
          ]
        },
        "rect": {
          "type": "object",
          "properties": {
            "x": {
              "type": "number"
            },
            "y": {
              "type": "number"
            },
            "w": {
              "type": "number"
            },
            "h": {
              "type": "number"
            }
          },
          "required": [
            "x",
            "y",
            "w",
            "h"
          ],
          "additionalProperties": false
        },
        "slideId": {
          "$ref": "#/definitions/SlideId"
        },
        "target": {
          "$ref": "#/definitions/DesignTarget"
        }
      },
      "required": [
        "type",
        "bytes",
        "mime",
        "rect",
        "slideId",
        "target"
      ],
      "additionalProperties": false
    },
    "ReplaceImageCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "ReplaceImage"
        },
        "id": {
          "$ref": "#/definitions/ElementId"
        },
        "bytes": {
          "type": "string"
        },
        "mime": {
          "type": "string",
          "enum": [
            "image/png",
            "image/jpeg",
            "image/gif",
            "image/webp"
          ]
        }
      },
      "required": [
        "type",
        "id",
        "bytes",
        "mime"
      ],
      "additionalProperties": false
    },
    "SetBackgroundImageCommand": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "const": "SetBackgroundImage"
        },
        "id": {
          "$ref": "#/definitions/SlideId"
        },
        "bytes": {
          "type": "string"
        },
        "mime": {
          "type": "string"
        },
        "crop": {
          "$ref": "#/definitions/ImageCrop"
        },
        "alpha": {
          "type": "number"
        },
        "tile": {
          "$ref": "#/definitions/ImageTilePlacement",
          "description": "缺少 tile 表示拉伸铺满页面。"
        }
      },
      "required": [
        "type",
        "id",
        "bytes",
        "mime"
      ],
      "additionalProperties": false
    },
    "ImageTilePlacement": {
      "type": "object",
      "properties": {
        "sx": {
          "type": "number"
        },
        "sy": {
          "type": "number"
        },
        "flip": {
          "type": "string"
        },
        "tx": {
          "type": "number",
          "description": "首块相对对齐锚点的额外偏移，单位为 Schema 的 CSS px。"
        },
        "ty": {
          "type": "number"
        },
        "algn": {
          "$ref": "#/definitions/ImageTileAlignment",
          "description": "OOXML ST_RectAlignment；缺省语义是左上角。"
        }
      },
      "required": [
        "sx",
        "sy",
        "flip"
      ],
      "additionalProperties": false,
      "description": "编辑命令只接受用户可控的放置语义；图片物理尺寸始终从字节推导。"
    },
    "AgentEmptyInput": {
      "type": "object",
      "additionalProperties": {
        "not": {}
      }
    }
  },
  "$id": "https://web-ppt.dev/schemas/agent-tools.schema.json"
} as const;
