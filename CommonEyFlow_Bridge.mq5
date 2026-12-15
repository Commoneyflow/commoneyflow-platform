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
   StringToCharArray(body, post, 0, StringLen(body), CP_UTF8);
   string resultHeaders;
   WebRequest("POST", url, headers, 5000, post, result, resultHeaders);
}

void ExecuteOpenOrder(string cmdId, string symbol, string side, double lot, double sl, double tp) {
   if(!SymbolSelect(symbol, true)) {
      SendTelemetry(cmdId, 0, "SYMBOL_NOT_FOUND");
      return;
   }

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

string ExtractJsonString(string src, string key) {
   string pattern = "\"" + key + "\":\"";
   int start = StringFind(src, pattern);
   if(start < 0) return "";
   start += StringLen(pattern);
   int end = StringFind(src, "\"", start);
   if(end < 0) return "";
   return StringSubstr(src, start, end - start);
}

double ExtractJsonNumber(string src, string key) {
   string pattern = "\"" + key + "\":";
   int start = StringFind(src, pattern);
   if(start < 0) return 0.0;
   start += StringLen(pattern);
   int endComma = StringFind(src, ",", start);
   int endBrace = StringFind(src, "}", start);
   int end = -1;
   if(endComma >= 0 && endBrace >= 0) end = MathMin(endComma, endBrace);
   else if(endComma >= 0) end = endComma;
   else if(endBrace >= 0) end = endBrace;
   if(end < 0) return 0.0;
   string raw = StringSubstr(src, start, end - start);
   StringTrimLeft(raw);
   StringTrimRight(raw);
   return StringToDouble(raw);
}

void ProcessCommandItem(string item) {
   string type = ExtractJsonString(item, "type");
   if(type != "OPEN_ORDER") return;

   string cmdId  = ExtractJsonString(item, "id");
   string symbol = ExtractJsonString(item, "symbol");
   string side   = ExtractJsonString(item, "side");
   double lot    = ExtractJsonNumber(item, "lot");
   double sl     = ExtractJsonNumber(item, "stopLoss");
   double tp     = ExtractJsonNumber(item, "takeProfit");

   ExecuteOpenOrder(cmdId, symbol, side, lot, sl, tp);
}

void OnTimer() {
   SendTelemetry("", 0, "HEARTBEAT");

   string url = ServerBaseUrl + "/api/commoneyflow/mt5/commands";
   char post[], result[];
   string resultHeaders;
   int code = WebRequest("GET", url, "", 5000, post, result, resultHeaders);

   if(code == 200) {
      string payload = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
      int pos = 0;
      while(true) {
         int objStart = StringFind(payload, "{", pos);
         if(objStart < 0) break;
         int objEnd = StringFind(payload, "}", objStart);
         if(objEnd < 0) break;
         string item = StringSubstr(payload, objStart, objEnd - objStart + 1);
         if(StringFind(item, "\"type\":\"OPEN_ORDER\"") >= 0) {
            ProcessCommandItem(item);
         }
         pos = objEnd + 1;
      }
   }
}
