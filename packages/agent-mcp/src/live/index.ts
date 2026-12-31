export {
  assertPeerInfo,
  assertWireCollabMessage,
  decodePinComment,
  defaultDocIdPrefix,
  defaultReplicaSlot,
  encodePinComment,
  fnv1a32,
  isValidProtocolId,
  isValidRoomId,
  LIVE_PROTOCOL_VERSION,
  MAX_REPLICA_SLOTS,
  parseClientMessage,
  parseServerMessage,
  parseWsConnectQuery,
  ProtocolValidationError,
  updatePinCommentStatus,
} from './protocol';
export type {
  ClientAiActivityMessage,
  ClientCollabMessage,
  ClientMessage,
  CollabMessage,
  CollabStamp,
  DecodedPinComment,
  HealthResponse,
  PeerInfo,
  PeerRole,
  PinCommentInput,
  PinStatus,
  PresenceMessage,
  PresenceUpdateMessage,
  ReplaceSnapshotMessage,
  RoomStateResponse,
  ServerAiActivityMessage,
  ServerCollabMessage,
  ServerErrorMessage,
  ServerMessage,
  SnapshotReplacedMessage,
  WelcomeMessage,
  WsConnectParams,
} from './protocol';

export {
  computeWebSocketAccept,
  connectWebSocket,
  encodeClosePayload,
  encodeWsFrame,
  rejectHttpUpgrade,
  upgradeHttpRequest,
  WS_OPCODE_BINARY,
  WS_OPCODE_CLOSE,
  WS_OPCODE_CONTINUATION,
  WS_OPCODE_PING,
  WS_OPCODE_PONG,
  WS_OPCODE_TEXT,
  WsConnection,
  WsFrameDecoder,
  WsHandshakeError,
  WsProtocolError,
} from './ws-codec';
export type {
  WsClientOptions,
  WsCloseEvent,
  WsConnectionOptions,
  WsFrame,
  WsMessageEvent,
} from './ws-codec';

export { createLiveRoomServer, LiveRoomServer } from './room-server';
export type { LiveRoomServerAddress, LiveRoomServerOptions } from './room-server';

export { attachLiveCollabSync, connectLiveAgentPeer, LiveAgentPeer } from './agent-peer';
export type {
  AgentExecOptions,
  AgentExecResult,
  LiveAgentPeerOptions,
  LiveCollabSyncHandle,
  LiveCollabSyncOptions,
} from './agent-peer';

export {
  addPinComment,
  listOpenReviewComments,
  listReviewComments,
  replyReviewComment,
  resolveReviewComment,
} from './review-comments';
export type {
  AddPinCommentInput,
  ReplyReviewCommentInput,
  ResolveReviewCommentInput,
  ResolveReviewCommentResult,
  ReviewCommentFilter,
  ReviewCommentItem,
  ReviewCommentReply,
} from './review-comments';

export { exportDeckFormats } from './export-formats';
export type {
  ExportDeckOptions,
  ExportDeckResult,
  ExportFormat,
  ExportPngPage,
  ExportPngResult,
  ExportPptxResult,
  ExportSource,
  ExportStandaloneHtmlResult,
  ExportSvgPage,
  ExportSvgResult,
} from './export-formats';
