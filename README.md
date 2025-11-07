# excel-template-api

## Usage

```bash
curl -X POST "http://localhost:3000/dev/template" \
  -H "X-Api-Key: EXCEL_TEMPLATE_API_KEY" \
  -H "Content-Type: multipart/form-data" \
  -F "template=@./Template.xlsx;type=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" \
  -F 'values={"grandpa":"Werner"}' \
  -o filled.xlsx
```