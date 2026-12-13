import type {IncomingMessage, Server as HttpServer, ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';

declare module 'node:http' {
    function createServer(
        requestListener: (
            request: IncomingMessage & {url: string},
            response: ServerResponse,
        ) => void,
    ): HttpServer;

    interface Server {
        address(): AddressInfo;
    }
}
