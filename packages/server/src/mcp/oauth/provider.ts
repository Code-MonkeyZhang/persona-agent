/**
 * @fileoverview MCP 远程服务器的 OAuthClientProvider 实现。
 *
 * 每个远程 MCP 服务器各有一个 provider 实例，绑定各自的持久化存储。
 * SDK 要求跳转浏览器授权时只把授权地址存进字段，浏览器拉起由 pool 层负责。
 */

import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import * as storage from './storage.js';
import { Logger } from '../../util/logger.js';
import { APP_NAME } from '../../util/app.js';

export class McpOAuthProvider implements OAuthClientProvider {
  private serverName: string;
  private filePath: string;

  /** 由 setRedirectUrl() 在回调服务器起好之后写入，在那之前端口号是未知的。 */
  private _redirectUrl: string | undefined;

  /**
   * 由 redirectToAuthorization() 写入，pool 层经 getAuthorizationUrl() 读走并拉起浏览器。
   */
  private _authorizationUrl: string | undefined;

  constructor(serverName: string, filePath: string) {
    this.serverName = serverName;
    this.filePath = filePath;
    this._redirectUrl = 'http://localhost:0/callback';
  }

  get redirectUrl(): string | undefined {
    return this._redirectUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      redirect_uris: this._redirectUrl ? [this._redirectUrl] : [],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      client_name: `${APP_NAME}-mcp-${this.serverName}`,
    };
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return storage.loadEntry(this.filePath, this.serverName).clientInfo;
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed): void {
    storage.saveEntry(
      this.filePath,
      this.serverName,
      { clientInfo: clientInformation },
      'client info'
    );
  }

  tokens(): OAuthTokens | undefined {
    return storage.loadEntry(this.filePath, this.serverName).tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    storage.saveEntry(this.filePath, this.serverName, { tokens }, 'tokens');
  }

  codeVerifier(): string {
    return storage.loadEntry(this.filePath, this.serverName).codeVerifier ?? '';
  }

  saveCodeVerifier(codeVerifier: string): void {
    storage.saveEntry(
      this.filePath,
      this.serverName,
      { codeVerifier },
      'code verifier'
    );
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this._authorizationUrl = authorizationUrl.toString();
    Logger.log(
      'MCP-OAuth',
      `Redirecting to authorization: ${this._authorizationUrl}`
    );
  }

  /**
   * SDK 要求的接口。按范围清理尚未实现，任何 scope 都清掉该服务的全部凭证。
   */
  invalidateCredentials(
    _scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'
  ): void {
    storage.clearOAuthData(this.filePath, this.serverName);
  }

  getAuthorizationUrl(): string | undefined {
    return this._authorizationUrl;
  }

  setRedirectUrl(url: string): void {
    this._redirectUrl = url;
  }
}
