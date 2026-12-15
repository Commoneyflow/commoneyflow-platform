#property strict

input string ServerBaseUrl = "http://127.0.0.1:3000";
input int    PollSeconds   = 3;

int OnInit() {
   EventSetTimer(PollSeconds);
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) {
   EventKillTimer();
}

void SendTelemetry(string commandId = "", long ticket = 0, string status = "HEARTBEAT") {
   string url = ServerBaseUrl + "/api/commoneyflow/mt5/telemetry";
   string headers = "Content-Type: application/json\r\n";

   string login  = IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN));
   string server = AccountInfoString(ACCOUNT_SERVER);
   string bal    = DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2);
   string eq     = DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2);
   string pnl    = DoubleToString(AccountInfoDouble(ACCOUNT_PROFIT), 2);

   string body = StringFormat(
      "{\"login\":\"%s\",\"server\":\"%s\",\"balance\":%s,\"equity\":%s,\"floatingPnl\":%s,\"commandId\":\"%s\",\"ticket\":%lld,\"status\":\"%s\"}",
      login, server, bal, eq, pnl, commandId, ticket, status
   );

   char post[], result[];
   StringToCharArray(body, post, 0, StringLen(body));
   string resultHeaders;
   WebRequest("POST", url, headers, 5000, post, result, resultHeaders);
}

void ExecuteOpenOrder(string cmdId, string symbol, string side, double lot, double sl, double tp) {
   MqlTradeRequest req;
   MqlTradeResult  res;
   ZeroMemory(req);
   ZeroMemory(res);

   double ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(symbol, SYMBOL_BID);

   req.action       = TRADE_ACTION_DEAL;
   req.symbol       = symbol;
   req.volume       = lot;
   req.sl           = sl;
   req.tp           = tp;
   req.deviation    = 20;
   req.magic        = 20261215;
   req.type_filling = ORDER_FILLING_FOK;

   if(side == "BUY") {
      req.type  = ORDER_TYPE_BUY;
      req.price = ask;
   } else if(side == "SELL") {
      req.type  = ORDER_TYPE_SELL;
      req.price = bid;
   } else {
      SendTelemetry(cmdId, 0, "INVALID_SIDE");
      return;
   }

   if(OrderSend(req, res)) {
      SendTelemetry(cmdId, (long)res.order, "EXECUTED");
   } else {
      SendTelemetry(cmdId, 0, "FAILED_" + IntegerToString(res.retcode));
   }
}

void OnTimer() {
   SendTelemetry("", 0, "HEARTBEAT");

   string url = ServerBaseUrl + "/api/commoneyflow/mt5/commands";
   char post[], result[];
   string resultHeaders;
   int code = WebRequest("GET", url, "", 5000, post, result, resultHeaders);

   if(code == 200) {
      string payload = CharArrayToString(result);
      if(StringFind(payload, "\"OPEN_ORDER\"") >= 0) {
         Print("COMMONEYFLOW Command Received: ", payload);
      }
   }
}
