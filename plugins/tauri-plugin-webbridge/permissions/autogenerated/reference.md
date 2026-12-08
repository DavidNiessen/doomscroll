## Default Permission

Grants nothing. The plugin adds the `respond` permission at runtime, scoped
to its own hidden webviews and to the origins of each session. App windows
never need access to this plugin's commands.

## Permission Table

<table>
<tr>
<th>Identifier</th>
<th>Description</th>
</tr>


<tr>
<td>

`webbridge:allow-respond`

</td>
<td>

Enables the respond command without any pre-configured scope.

</td>
</tr>

<tr>
<td>

`webbridge:deny-respond`

</td>
<td>

Denies the respond command without any pre-configured scope.

</td>
</tr>
</table>
