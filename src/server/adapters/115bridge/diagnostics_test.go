package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestResponseDiagnosticsExcludeUpstreamSecrets(t *testing.T) {
	diagnosticSecrets = []string{"secret-cookie"}
	defer func() { diagnosticSecrets = nil }()
	d := summarizeResponse("https://example.test/lixian?ac=add_task_urls&token=secret-cookie", 200,
		[]byte(`{"state":false,"errno":10008,"error":"任务已经存在","error_msg":"具体原因没有丢失","cookie":"secret-cookie","data":{"detail":"完整附加说明","token":"encrypted-secret"}}`))
	if d.Operation != "submit" || d.HTTPStatus != 200 || !d.JSON || d.State == nil || *d.State || d.Errno != 10008 {
		t.Fatalf("unexpected diagnostic: %+v", d)
	}
	b, _ := json.Marshal(d)
	if strings.Contains(string(b), "secret") {
		t.Fatal("upstream data leaked")
	}
	if !strings.Contains(string(b), "具体原因没有丢失") || !strings.Contains(string(b), "完整附加说明") {
		t.Fatal("error response details were discarded")
	}
	d = summarizeResponse("https://example.test/", 405, []byte("<html>secret-cookie</html>"))
	if d.JSON || d.HTTPStatus != 405 {
		t.Fatal("HTML gateway response not classified")
	}
}
